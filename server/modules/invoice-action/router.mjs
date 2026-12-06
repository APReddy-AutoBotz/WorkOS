import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { capacityCanonical, capacityHash } from '../planning/worker-capacity-service.mjs';
import { assertCommercialAuthority } from '../commercial-drafting/service.mjs';
import { scopedCapacityWorker } from '../planning/worker-capacity-service.mjs';
import { workApprovalOwner } from '../approvals/work-approval-service.mjs';
import { enqueueInvoiceActionChannels } from '../notifications/protected-approval-channel-queue.mjs';
import {
  INVOICE_ACTION_REQUIRED,
  INVOICE_ACTION_TRIGGERS,
  validInvoiceActionTemplate,
  renderInvoiceActionNotice,
  invoiceActionRecipients,
} from '../../../shared/invoice-action-required.mjs';

const uuid = z.string().uuid(),
  id = z.string().trim().min(1).max(200),
  hash = z.string().regex(/^[a-f0-9]{64}$/),
  reason = z.string().trim().min(3).max(1000),
  scope = (r) => [r.organizationScope.organizationId, r.organizationScope.legalEntityId],
  fingerprint = (v) => capacityHash(capacityCanonical(v)),
  fail = (statusCode, code, message) => Object.assign(Error(message), { statusCode, code });
const parse = (schema, v) => {
  const p = schema.safeParse(v);
  if (!p.success)
    throw fail(400, 'INVOICE_ACTION_INPUT', 'Explicit valid invoice action inputs are required.');
  return p.data;
};
export const createInvoiceActionRouter = (o) => {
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
      const value = await fn(c, r);
      await c.query('commit');
      begun = false;
      res.status(write && !value.replayed ? 201 : 200).json(value);
    } catch (e) {
      if (begun) await c.query('rollback').catch(() => {});
      if (e.statusCode) res.status(e.statusCode).json({ code: e.code, error: e.message });
      else if (['IAN01', 'IAN02', 'IAN03', 'IAN04', '23505', '23514', '40001', '40P01'].includes(e.code))
        res
          .status(e.code === 'IAN01' ? 403 : 409)
          .json({
            code: e.code === 'IAN01' ? 'INVOICE_ACTION_AUTHORITY' : 'INVOICE_ACTION_CONFLICT',
            error: 'The source, required relationship or operation changed. Reload.',
          });
      else {
        o.logError?.(e);
        res
          .status(503)
          .json({
            code: 'INVOICE_ACTION_UNCONFIRMED',
            error: 'The operation could not be confirmed. Read its original receipt.',
          });
      }
    } finally {
      c?.release();
    }
  };
  const envelope = async (c, r) => ({
    ownerKey: workApprovalOwner(r),
    actorUserId: r.user.sub,
    activeRole: r.user.activeRole,
    organizationId: scope(r)[0],
    legalEntityId: scope(r)[1],
    serverDate: (await c.query("select to_char((clock_timestamp() at time zone 'UTC')::date,'YYYY-MM-DD') d"))
      .rows[0].d,
  });
  const authorize = async (c, r, kind) => {
    const keys = [
      'commercial.contracts.view',
      'commercial.tm_billing.view',
      'commercial.invoice_drafts.view',
      'employees.view',
      'notifications.view',
      ...(kind === 'manager'
        ? ['commercial.contracts.manage', 'commercial.invoice_approval.manage']
        : kind === 'prepare'
          ? ['commercial.invoice_drafts.prepare']
          : []),
    ];
    for (const k of keys) await assertCommercialAuthority(c, r, k);
  };
  const fence = (r, k) => {
    if (workApprovalOwner(r) !== k)
      throw fail(409, 'INVOICE_ACTION_CONTEXT', 'Account, role or scope changed. Reload.');
  };
  const context = async (c, r, x) => {
    const [organizationId,legalEntityId]=scope(r);
    const {rows:[{auditEnabled}]}=await c.query(
      `select exists(select from schema_migrations where id='206_wos07_invoice_action_notice_audit') as "auditEnabled"`,
    );
    await c.query("select set_config('workos.invoice_action_context',$1,true)", [
      JSON.stringify({
        organizationId,
        legalEntityId,
        actorId: r.user.sub,
        activeRole: r.user.activeRole,
        operationId: r.operationId,
        ...(auditEnabled?{auditVersion:'v1',correlationId:r.correlationId}:{}),
        ...x,
      }),
    ]);
    return auditEnabled;
  };
  const auditValues=async(c,r,id,kind,auditEnabled,legacyValue)=>{
    if (!auditEnabled) return {newValue:legacyValue};
    const {rows:[values]}=await c.query(
      `select old_value as "oldValue",new_value as "newValue"
       from invoice_action_audit_values($1,$2,$3,$4)`,
      [id,...scope(r),kind],
    );
    return values;
  };
  const assertEngagement = async (c, r, engagementId) => {
    const result = await c.query('select invoice_action_engagement_supported($1,$2,$3) as supported', [
      ...scope(r),
      engagementId,
    ]);
    if (!result.rows[0].supported)
      throw fail(404, 'INVOICE_ACTION_SOURCE', 'Scoped invoice engagement unavailable.');
  };
  const batch = async (c, r, batchId, lock = false) => {
    const b = (
      await c.query(
        `select b.* from invoice_draft_batches b
        where b.id=$1 and b.organization_id=$2 and b.legal_entity_id=$3
          and invoice_action_batch_visible(b,$4,$5)${lock ? ' for update of b' : ''}`,
        [batchId, ...scope(r), r.user.sub, r.user.activeRole],
      )
    ).rows[0];
    if (!b) throw fail(404, 'INVOICE_ACTION_SOURCE', 'Scoped invoice source unavailable.');
    if (b.source_type === 'TM_SNAPSHOT') {
      const { rows } = await c.query(
        'select h.employee_id from invoice_draft_lines l join commercial_tm_valuations v on v.id=l.snapshot_id join work_submission_evidence e on e.id=v.submission_id join timesheets h on h.id=e.timesheet_id where l.batch_id=$1 order by l.sequence',
        [batchId],
      );
      for (const x of rows) await scopedCapacityWorker(c, r, x.employee_id, o.buildEmployeeScopeWhere, lock);
    }
    return b;
  };
  const prepareAssessment = async (c, batchId) => (
    await c.query(
      `select invoice_batch_governed_state(b.id) state,invoice_action_owner_current(b) owner_current,
        invoice_batch_lineage_hash(b.id) lineage_hash,invoice_action_template_current(b) template_id,
        (select count(*)::int from invoice_draft_lines l where l.batch_id=b.id) line_count,a.trigger_kind
      from invoice_draft_batches b left join lateral invoice_action_assessment(b) a on true where b.id=$1`,
      [batchId],
    )
  ).rows[0];
  const templateView = (x) => ({
    id: x.id,
    engagementId: x.engagement_id,
    sequence: x.sequence,
    previousId: x.previous_id,
    effectiveFrom: x.effective_from,
    definition: x.definition,
    actorId: x.actor_id,
    activeRole: x.active_role,
    requestId: x.request_id,
    reason: x.reason,
    createdAt: x.created_at,
  });
  const eventView = (x) => ({
    id: x.id,
    batchId: x.batch_id,
    templateId: x.template_id,
    eventKey: x.event_key,
    policyClass: x.policy_class,
    triggerKind: x.trigger_kind,
    lineageHash: x.lineage_hash,
    lineCount: x.line_count,
    actorId: x.actor_id,
    activeRole: x.active_role,
    requestId: x.request_id,
    reason: x.reason,
    createdAt: x.created_at,
  });
  router.get(
    '/template-receipts/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      await authorize(c, r, 'manager');
      const requestId = parse(uuid, r.params.id),
        x = (
          await c.query(
            'select *,effective_from::text from invoice_action_templates where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and active_role=$4 and request_id=$5',
            [...scope(r), r.user.sub, r.user.activeRole, requestId],
          )
        ).rows[0];
      if (!x) throw fail(404, 'INVOICE_ACTION_UNCONFIRMED', 'Original template is unavailable.');
      await assertEngagement(c, r, x.engagement_id);
      return { ...(await envelope(c, r)), template: templateView(x) };
    }),
  );
  router.get(
    '/templates',
    handle(false, async (c, r) => {
      const q = parse(z.object({ engagementId: id }).strict(), r.query);
      await authorize(c, r, 'manager');
      await assertEngagement(c, r, q.engagementId);
      const rows = (
        await c.query(
          'select *,effective_from::text from invoice_action_templates where organization_id=$1 and legal_entity_id=$2 and engagement_id=$3 order by sequence desc limit 20',
          [...scope(r), q.engagementId],
        )
      ).rows;
      return { ...(await envelope(c, r)), templates: rows.map(templateView) };
    }),
  );
  router.post(
    '/templates',
    handle(true, async (c, r) => {
      const d = parse(
        z
          .object({
            expectedOwnerKey: hash,
            requestId: uuid,
            expectedLatestId: uuid.nullable(),
            effectiveFrom: z.string().date(),
            definition: z.unknown().refine(validInvoiceActionTemplate),
            reason,
          })
          .strict(),
        r.body,
      );
      fence(r, d.expectedOwnerKey);
      await authorize(c, r, 'manager');
      const fp = fingerprint(d),
        def = d.definition;
      await assertEngagement(c, r, def.engagementId);
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-action-template-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      const old = (
        await c.query(
          'select *,effective_from::text from invoice_action_templates where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and request_id=$4',
          [...scope(r), r.user.sub, d.requestId],
        )
      ).rows[0];
      if (old) {
        if (old.request_fingerprint !== fp || old.active_role !== r.user.activeRole)
          throw fail(409, 'INVOICE_ACTION_KEY', 'Original template request differs.');
        return { ...(await envelope(c, r)), template: templateView(old), replayed: true };
      }
      const today = (await c.query("select (clock_timestamp() at time zone 'UTC')::date::text d")).rows[0].d;
      if (d.effectiveFrom < today)
        throw fail(400, 'INVOICE_ACTION_TEMPLATE', 'A prospective UTC effective date is required.');
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-action-template:${scope(r).join(':')}:${def.engagementId}`,
      ]);
      const e = (
        await c.query(
          'select id from commercial_engagements where organization_id=$1 and legal_entity_id=$2 and id=$3 for share',
          [...scope(r), def.engagementId],
        )
      ).rows[0];
      if (!e) throw fail(404, 'INVOICE_ACTION_SOURCE', 'Scoped engagement unavailable.');
      const prev = (
        await c.query(
          'select id,sequence from invoice_action_templates where organization_id=$1 and legal_entity_id=$2 and engagement_id=$3 order by sequence desc limit 1',
          [...scope(r), def.engagementId],
        )
      ).rows[0];
      if ((prev?.id ?? null) !== d.expectedLatestId)
        throw fail(409, 'INVOICE_ACTION_TEMPLATE', 'Template version changed.');
      const templateId = randomUUID();
      const auditEnabled = await context(c, r, { templateId });
      const x = (
        await c.query(
          'insert into invoice_action_templates(id,organization_id,legal_entity_id,engagement_id,sequence,previous_id,effective_from,definition,actor_id,active_role,request_id,request_fingerprint,reason,operation_id) values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14) returning *,effective_from::text',
          [
            templateId,
            ...scope(r),
            def.engagementId,
            (prev?.sequence ?? 0) + 1,
            prev?.id ?? null,
            d.effectiveFrom,
            JSON.stringify(def),
            r.user.sub,
            r.user.activeRole,
            d.requestId,
            fp,
            d.reason,
            r.operationId,
          ],
        )
      ).rows[0];
      await o.audit(c, r, {
        module: 'Invoice Action Notice',
        action: 'Configure Template',
        entityType: 'InvoiceActionTemplate',
        entityId: templateId,
        ...(await auditValues(c,r,templateId,'template',auditEnabled,{templateId,engagementId:x.engagement_id})),
        reason: 'Explicit prospective template.',
        details: 'No recipient override, external route or grant.',
      });
      return { ...(await envelope(c, r)), template: templateView(x), replayed: false };
    }),
  );
  router.get(
    '/sources',
    handle(false, async (c, r) => {
      const q = parse(z.object({ engagementId: id, after: uuid.optional() }).strict(), r.query);
      await authorize(c, r, 'prepare');
      await assertEngagement(c, r, q.engagementId);
      const { rows } = await c.query(
        `select b.id from invoice_draft_batches b
        where (b.organization_id,b.legal_entity_id,b.engagement_id)=($1,$2,$3)
          and ($4::uuid is null or b.id>$4) and invoice_batch_governed_state(b.id)='Draft'
          and invoice_action_batch_visible(b,$5,$6)
        order by b.id limit 21`,
        [...scope(r), q.engagementId, q.after ?? null, r.user.sub, r.user.activeRole],
      );
      const batchIds = rows.slice(0, 20).map((row) => row.id);
      return { ...(await envelope(c, r)), batchIds, nextAfter: rows.length > 20 ? batchIds.at(-1) : null };
    }),
  );
  router.get(
    '/sources/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      await authorize(c, r, 'prepare');
      const b = await batch(c, r, parse(uuid, r.params.id));
      const current = await prepareAssessment(c, b.id);
      return {
        ...(await envelope(c, r)),
        source: {
          batchId: b.id,
          engagementId: b.engagement_id,
          state: current.state,
          ownerCurrent: current.owner_current,
          lineCount: current.line_count,
          lineageHash: current.lineage_hash,
          triggerKind: current.trigger_kind,
          templateId: current.template_id,
          ownerUserId: b.owner_user_id,
          preparerUserId: b.preparer_user_id,
        },
      };
    }),
  );
  router.get(
    '/receipts/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      await authorize(c, r, 'view');
      const requestId = parse(uuid, r.params.id),
        x = (
          await c.query(
            'select * from invoice_action_events where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and active_role=$4 and request_id=$5',
            [...scope(r), r.user.sub, r.user.activeRole, requestId],
          )
        ).rows[0];
      if (!x) throw fail(404, 'INVOICE_ACTION_UNCONFIRMED', 'Original assessment is unavailable.');
      await batch(c, r, x.batch_id);
      return { ...(await envelope(c, r)), event: eventView(x) };
    }),
  );
  router.post(
    '/assessments',
    handle(true, async (c, r) => {
      const d = parse(
        z
          .object({
            expectedOwnerKey: hash,
            requestId: uuid,
            batchId: uuid,
            templateId: uuid,
            lineageHash: hash,
            expectedTrigger: z.enum(INVOICE_ACTION_TRIGGERS).optional(),
            reason,
          })
          .strict(),
        r.body,
      );
      fence(r, d.expectedOwnerKey);
      await authorize(c, r, 'prepare');
      const b = await batch(c, r, d.batchId, true),
        fp = fingerprint(d);
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-action-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      const old = (
        await c.query(
          'select * from invoice_action_events where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and request_id=$4',
          [...scope(r), r.user.sub, d.requestId],
        )
      ).rows[0];
      if (old) {
        if (
          old.request_fingerprint !== fp ||
          old.active_role !== r.user.activeRole ||
          old.batch_id !== d.batchId
        )
          throw fail(409, 'INVOICE_ACTION_KEY', 'Original assessment differs.');
        return { ...(await envelope(c, r)), event: eventView(old), replayed: true };
      }
      const current = await prepareAssessment(c, b.id);
      if (
        current.trigger_kind !== (d.expectedTrigger ?? 'EMPTY_DRAFT_ASSESSMENT') ||
        current.lineage_hash !== d.lineageHash
      )
        throw fail(409, 'INVOICE_ACTION_SOURCE', 'An exact current Draft deficiency is required.');
      if (current.template_id !== d.templateId)
        throw fail(409, 'INVOICE_ACTION_TEMPLATE', 'A current explicit template is required.');
      const p = (
        await c.query('select * from invoice_action_templates where id=$1', [current.template_id])
      ).rows[0];
      const eventId = randomUUID(),
        rendered = renderInvoiceActionNotice(p.definition, b.id),
        recipients = invoiceActionRecipients(
          { userId: b.owner_user_id, role: b.owner_role },
          { userId: b.preparer_user_id, role: b.preparer_role },
        );
      const auditEnabled = await context(c, r, { eventId, batchId: b.id, templateId: p.id });
      const ev = (
        await c.query(
          `insert into invoice_action_events(id,organization_id,legal_entity_id,batch_id,template_id,event_key,
            policy_class,trigger_kind,lineage_hash,line_count,locale,title,body,actor_id,active_role,request_id,
            request_fingerprint,reason,operation_id)
          values($1,$2,$3,$4,$5,$6,'ACTION_REQUIRED',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning *`,
          [
            eventId,
            ...scope(r),
            b.id,
            p.id,
            INVOICE_ACTION_REQUIRED,
            current.trigger_kind,
            current.lineage_hash,
            current.line_count,
            p.definition.locale,
            rendered.title,
            rendered.body,
            r.user.sub,
            r.user.activeRole,
            d.requestId,
            fp,
            d.reason,
            r.operationId,
          ],
        )
      ).rows[0];
      for (const rec of recipients) {
        const rid = randomUUID();
        await c.query(
          "insert into invoice_action_recipients(id,event_id,user_id,reasons,in_app,channel_decision) values($1,$2,$3,$4,true,'Required')",
          [rid, eventId, rec.userId, rec.relationships.map((x) => x.reason)],
        );
        await c.query(
          "insert into invoice_action_deliveries(id,recipient_id,channel,status,attempt) values($1,$2,'InApp','Delivered',1)",
          [randomUUID(), rid],
        );
      }
      await enqueueInvoiceActionChannels(c, r, eventId);
      await o.audit(c, r, {
        module: 'Invoice Action Notice',
        action: current.trigger_kind === 'EMPTY_DRAFT_ASSESSMENT' ? 'Assess Empty Draft' : 'Assess Draft Remediation',
        entityType: 'InvoiceActionEvent',
        entityId: eventId,
        ...(await auditValues(c,r,eventId,'assessment',auditEnabled,
          {eventId,batchId:ev.batch_id,templateId:ev.template_id,lineageHash:ev.lineage_hash})),
        reason: 'Scoped Draft remediation assessment.',
        details: 'Required in-app recipients and any configured external intents retained.',
      });
      return { ...(await envelope(c, r)), event: eventView(ev), replayed: false };
    }),
  );
  return router;
};
