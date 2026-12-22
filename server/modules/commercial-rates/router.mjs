import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { assertCommercialAuthority } from '../commercial-drafting/service.mjs';
import { lockCommercialLifecycle } from '../commercial-drafting/project-mutation.mjs';
import { workApprovalOwner } from '../approvals/work-approval-service.mjs';
import {rateSourceReadPermissions} from './adopted-rate-source.mjs';
import { scopedCapacityWorker } from '../planning/worker-capacity-service.mjs';

const id = z.string().min(1).max(200),
  date = z.string().date(),
  uuid = z.string().uuid(),
  kind = z.enum(['billing', 'cost']),
  binding = z.enum(['contract', 'engagement', 'worker']);
const command = z
  .object({
    requestId: uuid,
    streamId: uuid,
    expectedLatestId: uuid.nullable(),
    kind,
    bindingType: binding,
    bindingId: id,
    effectiveFrom: date,
    effectiveTo: date,
    currency: z.string().regex(/^[A-Z]{3}$/),
    unit: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
    amount: z.string().regex(/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/),
    priority: z.number().int().min(0).max(1000000),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict()
  .refine(
    (x) =>
      x.effectiveFrom <= x.effectiveTo &&
      ((x.kind === 'billing' && ['contract', 'engagement'].includes(x.bindingType)) ||
        (x.kind === 'cost' && x.bindingType === 'worker')),
  );
const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const scope = (r) => [r.organizationScope.organizationId, r.organizationScope.legalEntityId];
// Keep existing writers usable while the revision-audit migration is being applied.
const candidateRevisionAuditAvailable = async (client) => (await client.query(
  "select to_regprocedure('public.commercial_rate_candidate_audit(public.commercial_rate_candidates,boolean)') is not null as ready",
)).rows[0].ready;

const projection = `id,stream_id as "streamId",sequence,previous_id as "previousId",kind,binding_type as "bindingType",binding_id as "bindingId",effective_from::text as "effectiveFrom",effective_to::text as "effectiveTo",currency,unit,amount::text,priority,request_id as "requestId",actor_id as "actorId",active_role as "activeRole",reason,created_at as "createdAt"`;
const permission = (k, write = false) =>
  k === 'billing'
    ? `commercial.rate_candidates.${write ? 'manage' : 'view'}`
    : `commercial.cost_candidates.${write ? 'manage' : 'view'}`;
const parse = (s, v) => {
  const p = s.safeParse(v);
  if (!p.success)
    throw failure(400, 'RATE_CANDIDATE_INVALID', 'Provide an explicit valid candidate or preview query.');
  return p.data;
};
const authorize = async (c, r, k, write = false) => {
  const keys = [
    ...rateSourceReadPermissions(k),
    ...(write ? [permission(k, true)] : []),
  ].sort();
  const held = await c.query(
    'select 1 from user_organization_scopes where user_id=$1 and organization_id=$2 and legal_entity_id=$3 and active for share',
    [r.user.sub, ...scope(r)],
  );
  if (!held.rowCount) throw failure(403, 'RATE_AUTHORITY', 'Current scoped authority is unavailable.');
  await c.query(
    'select permission_key from role_permissions where role_name=$1 and permission_key=any($2::text[]) order by permission_key for share',
    [r.user.activeRole, keys],
  );
  await c.query(
    'select permission_key from user_permission_grants where user_id=$1 and permission_key=any($2::text[]) order by permission_key for share',
    [r.user.sub, keys],
  );
  for (const key of keys) await assertCommercialAuthority(c, r, key);
};
const ref = async (c, r, k, t, refId, o, lock = false) => {
  if (k === 'cost') {
    if (t !== 'worker')
      throw failure(400, 'RATE_CANDIDATE_INVALID', 'A worker is required for a cost candidate.');
    const w = await scopedCapacityWorker(c, r, refId, o.buildEmployeeScopeWhere, lock);
    if (w.status === 'Exited')
      throw failure(404, 'RATE_SOURCE_UNAVAILABLE', 'The selected worker is unavailable.');
    return w;
  }
  const table =
    t === 'contract' ? 'commercial_contracts' : t === 'engagement' ? 'commercial_engagements' : null;
  if (!table) throw failure(400, 'RATE_CANDIDATE_INVALID', 'A contract or engagement is required.');
  const fields = t === 'engagement' ? '*,starts_on::text as starts_on,ends_on::text as ends_on' : '*';
  const row = (
    await c.query(
      `select ${fields} from ${table} where organization_id=$1 and legal_entity_id=$2 and id=$3${lock ? ' for share' : ''}`,
      [...scope(r), refId],
    )
  ).rows[0];
  if (!row || (t === 'engagement' && !row.contract_id))
    throw failure(404, 'RATE_SOURCE_UNAVAILABLE', 'The scoped commercial source is unavailable.');
  return row;
};
const context = async (c, r) => ({
  ownerKey: workApprovalOwner(r),
  actorUserId: r.user.sub,
  activeRole: r.user.activeRole,
  organizationId: r.organizationScope.organizationId,
  legalEntityId: r.organizationScope.legalEntityId,
  serverDate: (await c.query("select to_char((clock_timestamp() at time zone 'UTC')::date,'YYYY-MM-DD')d"))
    .rows[0].d,
  previewOnly: true,
});
const owned = async (c, r, id) =>
  (
    await c.query(
      `select ${projection},command from commercial_rate_candidates where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and active_role=$4 and request_id=$5`,
      [...scope(r), r.user.sub, r.user.activeRole, id],
    )
  ).rows[0];
const canonical = (x) =>
  JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))));
export const createRateCandidateRouter = (o) => {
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
      const v = await fn(c, r);
      await c.query('commit');
      begun = false;
      res.status(write && !v.replayed ? 201 : 200).json(v);
    } catch (e) {
      if (begun) await c.query('rollback').catch(() => {});
      if (e.statusCode) res.status(e.statusCode).json({ code: e.code, error: e.message });
      else if (e.code === 'CLT01') res.status(409).json({ code: 'RATE_CONFLICT', error: 'The commercial lifecycle is closed.' });
      else if (
        [
          '23505',
          '23514',
          '40001',
          '40P01',
          'RCC01',
          'RCC02',
          'RCC03',
          'RCC04',
          'RCO01',
          'RCO02',
          'RCO03',
          'RCO04',
        ].includes(e.code)
      ) {
        const denied = ['RCC01', 'RCO01'].includes(e.code);
        res.status(denied ? 403 : 409).json({
          code: denied ? 'RATE_AUTHORITY' : 'RATE_CONFLICT',
          error: denied ? 'Current scoped authority is unavailable.' : 'Candidate source changed; reload.',
        });
      } else {
        o.logError?.(e);
        res.status(503).json({
          code: 'RATE_UNCONFIRMED',
          error: 'Operation could not be confirmed. Read the original receipt.',
        });
      }
    } finally {
      c?.release();
    }
  };
  router.get(
    '/candidates',
    handle(false, async (c, r) => {
      const q = parse(z.object({ kind, bindingType: binding, bindingId: id, beforeId: uuid.optional() }).strict(), r.query);
      await authorize(c, r, q.kind);
      await ref(c, r, q.kind, q.bindingType, q.bindingId, o);
      const rows = (
        await c.query(
          `select ${projection} from commercial_rate_candidates
           where organization_id=$1 and legal_entity_id=$2 and kind=$3 and binding_type=$4 and binding_id=$5
             and ($6::uuid is null or (created_at,id) < (
               select marker.created_at,marker.id from commercial_rate_candidates marker
               where marker.id=$6 and marker.organization_id=$1 and marker.legal_entity_id=$2
                 and marker.kind=$3 and marker.binding_type=$4 and marker.binding_id=$5))
           order by created_at desc,id desc limit 101`,
          [...scope(r), q.kind, q.bindingType, q.bindingId, q.beforeId ?? null],
        )
      ).rows;
      return { ...(await context(c, r)), candidates: rows.slice(0, 100), truncated: rows.length > 100 };
    }),
  );
  router.get(
    '/receipts/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      const x = await owned(c, r, parse(uuid, r.params.id));
      if (!x) throw failure(404, 'RATE_UNCONFIRMED', 'No original receipt is confirmed.');
      await authorize(c, r, x.kind);
      await ref(c, r, x.kind, x.bindingType, x.bindingId, o);
      delete x.command;
      return { ...(await context(c, r)), candidate: x };
    }),
  );
  router.get(
    '/preview',
    handle(false, async (c, r) => {
      const q = parse(
        z
          .object({
            kind,
            sourceId: id,
            asOf: date,
            currency: z.string().regex(/^[A-Z]{3}$/),
            unit: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
          })
          .strict(),
        r.query,
      );
      await authorize(c, r, q.kind);
      let bindings;
      if (q.kind === 'billing') {
        const e = await ref(c, r, 'billing', 'engagement', q.sourceId, o);
        if (q.asOf < String(e.starts_on).slice(0, 10) || q.asOf > String(e.ends_on).slice(0, 10))
          throw failure(409, 'RATE_SOURCE_DATE', 'The engagement is outside its stored dates.');
        bindings = [
          ['engagement', e.id],
          ['contract', e.contract_id],
        ];
      } else {
        await ref(c, r, 'cost', 'worker', q.sourceId, o);
        bindings = [['worker', q.sourceId]];
      }
      const rows = (
        await c.query(
          `select ${projection} from commercial_rate_candidates where organization_id=$1 and legal_entity_id=$2 and kind=$3 and effective_from<=$4::date and effective_to>=$4::date and currency=$5 and unit=$6 and ((binding_type=$7 and binding_id=$8) or (binding_type=$9 and binding_id=$10)) order by priority desc,id limit 2`,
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
          : 'candidate';
      return {
        ...(await context(c, r)),
        selection: q,
        result,
        candidate: result === 'candidate' ? rows[0] : null,
        matchingBasis: result === 'candidate' ? rows[0].bindingType : null,
      };
    }),
  );
  router.post(
    '/candidates',
    handle(true, async (c, r) => {
      const d = parse(command, r.body);
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `rate-candidate-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      await authorize(c, r, d.kind, true);
      await ref(c, r, d.kind, d.bindingType, d.bindingId, o, true);
      const old = await owned(c, r, d.requestId);
      if (old) {
        if (canonical(old.command) !== canonical(d))
          throw failure(409, 'RATE_KEY_CONFLICT', 'The original request used different input.');
        delete old.command;
        return { ...(await context(c, r)), candidate: old, replayed: true };
      }
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `rate-candidate:${scope(r).join(':')}:${d.streamId}`,
      ]);
      await authorize(c, r, d.kind, true);
      await ref(c, r, d.kind, d.bindingType, d.bindingId, o, true);
      const prior = (
        await c.query(
          `select ${projection} from commercial_rate_candidates where organization_id=$1 and legal_entity_id=$2 and stream_id=$3 order by sequence desc limit 1`,
          [...scope(r), d.streamId],
        )
      ).rows[0];
      if ((prior?.id ?? null) !== d.expectedLatestId)
        throw failure(409, 'RATE_STALE', 'Candidate version changed.');
      const ctx = await context(c, r);
      if (d.effectiveFrom < ctx.serverDate || (prior && d.effectiveFrom <= prior.effectiveTo))
        throw failure(409, 'RATE_DATE_CONFLICT', 'Use a current or future non-overlapping interval.');
      const eventId = randomUUID();
      const revisionAudit = await candidateRevisionAuditAvailable(c);
      await c.query("select set_config('workos.rate_candidate_context',$1,true)", [
        JSON.stringify({
          eventId,
          organizationId: scope(r)[0],
          legalEntityId: scope(r)[1],
          actorId: r.user.sub,
          activeRole: r.user.activeRole,
          operationId: r.operationId,
          ...(revisionAudit ? { correlationId: r.correlationId } : {}),
        }),
      ]);
      const row = (
        await c.query(
          `insert into commercial_rate_candidates(id,organization_id,legal_entity_id,stream_id,sequence,previous_id,kind,binding_type,binding_id,effective_from,effective_to,currency,unit,amount,priority,command,request_id,actor_id,active_role,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18,$19,$20,$21)returning ${projection}`,
          [
            eventId,
            ...scope(r),
            d.streamId,
            (prior?.sequence ?? 0) + 1,
            prior?.id ?? null,
            d.kind,
            d.bindingType,
            d.bindingId,
            d.effectiveFrom,
            d.effectiveTo,
            d.currency,
            d.unit,
            d.amount,
            d.priority,
            JSON.stringify(d),
            d.requestId,
            r.user.sub,
            r.user.activeRole,
            d.reason,
            r.operationId,
          ],
        )
      ).rows[0];
      const audit = revisionAudit
        ? (await c.query(
          'select evidence.* from commercial_rate_candidates saved cross join lateral commercial_rate_candidate_audit(saved, true) evidence where saved.id=$1',
          [eventId],
        )).rows[0]
        : {
          before_state: prior ? { candidateId: prior.id, kind: prior.kind } : null,
          after_state: { candidateId: eventId, kind: d.kind },
        };
      await o.audit(c, r, {
        module: 'Rate Candidate',
        action: 'Record Candidate',
        entityType: 'RateCandidate',
        entityId: eventId,
        oldValue: audit.before_state,
        newValue: audit.after_state,
        reason: 'Protected commercial candidate recorded.',
        details: 'Unapproved preview-only candidate; no effective rate, calculation or billing change.',
      });
      return { ...ctx, candidate: row, replayed: false };
    }),
  );
  const ownerCommand = z
    .object({
      requestId: uuid,
      candidateId: uuid,
      expectedOwnerEventId: uuid.nullable(),
      ownerUserId: uuid,
      ownerRole: z.string().min(1).max(200),
      reason: z.string().trim().min(3).max(1000),
    })
    .strict();
  const ownerProjection = `id,candidate_id as "candidateId",sequence,previous_id as "previousId",owner_user_id as "ownerUserId",owner_role as "ownerRole",request_id as "requestId",actor_id as "actorId",active_role as "activeRole",reason,created_at as "createdAt"`;
  const ownerCandidate = async (c, r, candidateId, write = false) => {
    const x = (
      await c.query(
        'select * from commercial_rate_candidates where organization_id=$1 and legal_entity_id=$2 and id=$3',
        [...scope(r), candidateId],
      )
    ).rows[0];
    if (!x) throw failure(404, 'OWNER_SOURCE_UNAVAILABLE', 'Candidate is unavailable in this scope.');
    await authorize(c, r, x.kind, write);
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
    await ref(c, r, x.kind, x.binding_type, x.binding_id, o, write);
    return x;
  };
  const getOwner = async (c, r, candidateId) =>
    (
      await c.query(
        `select ${ownerProjection},valid_candidate_owner(organization_id,legal_entity_id,(select x from commercial_rate_candidates x where x.id=candidate_id),owner_user_id,owner_role) as eligible from commercial_candidate_owners where organization_id=$1 and legal_entity_id=$2 and candidate_id=$3 order by sequence desc limit 1`,
        [...scope(r), candidateId],
      )
    ).rows[0] ?? null;
  router.get(
    '/owners/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      const candidateId = parse(uuid, r.params.id),
        candidate = await ownerCandidate(c, r, candidateId),
        current = await getOwner(c, r, candidateId);
      return { ...(await context(c, r)), candidateId, kind: candidate.kind, current };
    }),
  );
  router.get(
    '/owners/:id/choices',
    handle(false, async (c, r) => {
      const candidateId = parse(uuid, r.params.id);
      const { afterUser } = parse(z.object({ afterUser: uuid.optional() }).strict(), r.query);
      const candidate = await ownerCandidate(c, r, candidateId, true);
      await assertCommercialAuthority(c, r, 'employees.view');
      // Return only visible worker labels and eligible account/role pairs. The actor can
      // identify their own account even when it has no corresponding employee record.
      const params = [...scope(r), candidateId, r.user.sub, afterUser ?? null];
      const visible = o.buildEmployeeScopeWhere(r, params, 'e');
      const { rows } = await c.query(
        `select u.id, e.name, e.employee_id as code,
                array_agg(role.name order by role.name) as roles
           from commercial_rate_candidates candidate
           join user_organization_scopes s on s.organization_id=candidate.organization_id
             and s.legal_entity_id=candidate.legal_entity_id and s.active
           join users u on u.id=s.user_id and u.status='Active'
           join user_roles ur on ur.user_id=u.id
           join roles role on role.id=ur.role_id
           left join employees e on e.id=u.employee_record_id and (${visible})
          where candidate.organization_id=$1 and candidate.legal_entity_id=$2 and candidate.id=$3
            and (e.id is not null or u.id=$4) and ($5::uuid is null or u.id>$5)
            and valid_candidate_owner($1,$2,candidate,u.id,role.name)
          group by u.id,e.name,e.employee_id order by u.id limit 51`,
        params,
      );
      const users = rows.slice(0, 50);
      return {
        ...(await context(c, r)), candidateId, kind: candidate.kind, users,
        nextUser: rows.length > users.length ? users.at(-1).id : null,
      };
    }),
  );
  router.get(
    '/owner-receipts/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      const requestId = parse(uuid, r.params.id),
        row = (
          await c.query(
            `select ${ownerProjection} from commercial_candidate_owners where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and active_role=$4 and request_id=$5`,
            [...scope(r), r.user.sub, r.user.activeRole, requestId],
          )
        ).rows[0];
      if (!row) throw failure(404, 'OWNER_UNCONFIRMED', 'Original owner receipt is unavailable.');
      const candidate = await ownerCandidate(c, r, row.candidateId);
      return { ...(await context(c, r)), kind: candidate.kind, owner: row };
    }),
  );
  router.post(
    '/owners',
    handle(true, async (c, r) => {
      const d = parse(ownerCommand, r.body);
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `candidate-owner-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      const candidate = await ownerCandidate(c, r, d.candidateId, true);
      const old = (
        await c.query(
          `select ${ownerProjection} from commercial_candidate_owners where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and request_id=$4`,
          [...scope(r), r.user.sub, d.requestId],
        )
      ).rows[0];
      if (old) {
        if (
          old.activeRole !== r.user.activeRole ||
          old.candidateId !== d.candidateId ||
          old.previousId !== d.expectedOwnerEventId ||
          old.ownerUserId !== d.ownerUserId ||
          old.ownerRole !== d.ownerRole ||
          old.reason !== d.reason
        )
          throw failure(409, 'OWNER_KEY_CONFLICT', 'The original request used different input.');
        return { ...(await context(c, r)), kind: candidate.kind, owner: old, replayed: true };
      }
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `candidate-owner:${scope(r).join(':')}:${d.candidateId}`,
      ]);
      await ownerCandidate(c, r, d.candidateId, true);
      await c.query(
        'select u.id from users u join user_roles ur on ur.user_id=u.id join roles role on role.id=ur.role_id join user_organization_scopes s on s.user_id=u.id where u.id=$1 and role.name=$2 and s.organization_id=$3 and s.legal_entity_id=$4 for share of u,ur,role,s',
        [d.ownerUserId, d.ownerRole, ...scope(r)],
      );
      await c.query(
        'select permission_key from role_permissions where role_name=$1 order by permission_key for share',
        [d.ownerRole],
      );
      await c.query(
        'select permission_key from user_permission_grants where user_id=$1 order by permission_key for share',
        [d.ownerUserId],
      );
      if (
        !(
          await c.query(
            'select valid_candidate_owner($1,$2,(select x from commercial_rate_candidates x where x.id=$3),$4,$5) valid',
            [...scope(r), d.candidateId, d.ownerUserId, d.ownerRole],
          )
        ).rows[0].valid
      )
        throw failure(409, 'OWNER_UNAVAILABLE', 'The selected owner no longer has required scoped access.');
      const previous = await getOwner(c, r, d.candidateId);
      if ((previous?.id ?? null) !== d.expectedOwnerEventId)
        throw failure(409, 'OWNER_STALE', 'Owner changed; reload before reviewing.');
      const eventId = randomUUID();
      const revisionAudit = await candidateRevisionAuditAvailable(c);
      await c.query("select set_config('workos.candidate_owner_context',$1,true)", [
        JSON.stringify({
          eventId,
          organizationId: scope(r)[0],
          legalEntityId: scope(r)[1],
          actorId: r.user.sub,
          activeRole: r.user.activeRole,
          operationId: r.operationId,
          ...(revisionAudit ? { correlationId: r.correlationId } : {}),
        }),
      ]);
      const row = (
        await c.query(
          `insert into commercial_candidate_owners(id,organization_id,legal_entity_id,candidate_id,sequence,previous_id,owner_user_id,owner_role,request_id,actor_id,active_role,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)returning ${ownerProjection}`,
          [
            eventId,
            ...scope(r),
            d.candidateId,
            (previous?.sequence ?? 0) + 1,
            previous?.id ?? null,
            d.ownerUserId,
            d.ownerRole,
            d.requestId,
            r.user.sub,
            r.user.activeRole,
            d.reason,
            r.operationId,
          ],
        )
      ).rows[0];
      const audit = revisionAudit
        ? (await c.query(
          'select evidence.* from commercial_candidate_owners saved cross join lateral commercial_candidate_owner_audit(saved, true) evidence where saved.id=$1',
          [eventId],
        )).rows[0]
        : {
          before_state: previous ? { ownerEventId: previous.id, candidateId: d.candidateId } : null,
          after_state: { ownerEventId: eventId, candidateId: d.candidateId },
        };
      await o.audit(c, r, {
        module: 'Commercial Owner',
        action: 'Assign Owner',
        entityType: 'CommercialCandidateOwner',
        entityId: eventId,
        oldValue: audit.before_state,
        newValue: audit.after_state,
        reason: 'Protected commercial owner recorded.',
        details: 'Ownership does not grant approval or financial authority.',
      });
      return { ...(await context(c, r)), kind: candidate.kind, owner: row, replayed: false };
    }),
  );
  return router;
};

// Reuse the same scoped candidate boundaries in the commercial approval domain.
export {
  authorize as authorizeRateCandidate,
  ref as scopedRateCandidateSource,
  context as rateCandidateContext,
  projection as rateCandidateProjection,
};
