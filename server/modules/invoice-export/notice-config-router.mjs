import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { capacityCanonical, capacityHash } from '../planning/worker-capacity-service.mjs';
import { assertCommercialAuthority } from '../commercial-drafting/service.mjs';
import { workApprovalOwner } from '../approvals/work-approval-service.mjs';
import { validInvoiceExportNotificationPolicy } from '../../../shared/invoice-export-notification.mjs';
// HTTPS targets are selected from deployment configuration.
export const createInvoiceNoticeConfigRouter = (o) => {
  const router = Router(),
    uuid = z.string().uuid(),
    hash = z.string().regex(/^[a-f0-9]{64}$/),
    reason = z.string().trim().min(3).max(1000),
    scope = (r) => [r.organizationScope.organizationId, r.organizationScope.legalEntityId],
    fail = (statusCode, code, message) => Object.assign(Error(message), { statusCode, code }),
    parse = (s, v) => {
      const x = s.safeParse(v);
      if (!x.success) throw fail(400, 'INVOICE_NOTICE_INPUT', 'Explicit valid configuration is required.');
      return x.data;
    },
    fingerprint = (x) => capacityHash(capacityCanonical(x));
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
      else if (['INC01', 'INC02', 'INC03', '23505', '23514', '40001', '40P01'].includes(e.code))
        res.status(e.code === 'INC01' ? 403 : 409).json({
          code: e.code === 'INC01' ? 'INVOICE_NOTICE_AUTHORITY' : 'INVOICE_NOTICE_CONFLICT',
          error: 'Current configuration, scope or authority changed. Reload.',
        });
      else {
        o.logError?.(e);
        res.status(503).json({
          code: 'INVOICE_NOTICE_UNCONFIRMED',
          error: 'The operation could not be confirmed. Read the original receipt.',
        });
      }
    } finally {
      c?.release();
    }
  };
  const envelope = (r) => ({
    ownerKey: workApprovalOwner(r),
    actorUserId: r.user.sub,
    activeRole: r.user.activeRole,
    organizationId: r.organizationScope.organizationId,
    legalEntityId: r.organizationScope.legalEntityId,
  });
  const authorize = async (c, r, key) => {
    await assertCommercialAuthority(c, r, key);
  };
  const requireMilestoneScope = async (c, r, engagementId) => {
    const e = (
      await c.query(
        'select model from commercial_engagements where organization_id=$1 and legal_entity_id=$2 and id=$3',
        [...scope(r), engagementId],
      )
    ).rows[0];
    if (e?.model==='managed_service') {
      try { await assertCommercialAuthority(c,r,'commercial.service_units.issue'); }
      catch (err) {
        if (err.code!=='COMMERCIAL_PERMISSION_DENIED') throw err;
        await assertCommercialAuthority(c,r,'commercial.service_periods.issue');
      }
    }
    if (e?.model==='fixed_fee') await assertCommercialAuthority(c,r,'commercial.fixed_fee_eligibility.issue');
    if (e?.model==='retainer') await assertCommercialAuthority(c,r,'commercial.retainer_eligibility.issue');
    if (e?.model === 'milestone') await assertCommercialAuthority(c, r, 'commercial.milestone_billing.view');
  };
  const context = async (c, r, id, destinationHash = null) => {
    const [organizationId,legalEntityId] = scope(r);
    const {rows:[{auditEnabled}]} = await c.query(
      `select exists(select from schema_migrations where id='204_wos06_invoice_notice_configuration_audit') as "auditEnabled"`,
    );
    await c.query("select set_config('workos.invoice_notice_context',$1,true)", [
      JSON.stringify({
        recordId: id,
        organizationId,
        legalEntityId,
        actorId: r.user.sub,
        activeRole: r.user.activeRole,
        operationId: r.operationId,
        ...(destinationHash ? {destinationHash} : {}),
        ...(auditEnabled ? {auditVersion:'v1',correlationId:r.correlationId} : {}),
      }),
    ]);
    return auditEnabled;
  };
  const auditValues = async (c, r, id, kind, auditEnabled, legacyValue) => {
    if (!auditEnabled) return {newValue:legacyValue};
    const {rows:[values]} = await c.query(
      `select old_value as "oldValue", new_value as "newValue"
       from invoice_notice_configuration_audit_values($1,$2,$3,$4)`,
      [id,...scope(r),kind],
    );
    return values;
  };
  const routeView = (x) => ({
    id: x.id,
    routeKey: x.route_key,
    sequence: x.sequence,
    previousId: x.previous_id,
    label: x.label,
    active: x.active,
    routeKind: x.route_kind,
    requestId: x.request_id,
    actorId: x.actor_id,
    activeRole: x.active_role,
    reason: x.reason,
    createdAt: x.created_at,
  });
  const policyView = (x) => ({
    id: x.id,
    engagementId: x.engagement_id,
    sequence: x.sequence,
    previousId: x.previous_id,
    effectiveFrom: x.effective_from,
    definition: x.definition,
    requestId: x.request_id,
    actorId: x.actor_id,
    activeRole: x.active_role,
    reason: x.reason,
    createdAt: x.created_at,
  });
  const body = z.object({ expectedOwnerKey: hash, requestId: uuid, reason }).strict();
  router.get(
    '/route-receipts/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      await authorize(c, r, 'integrations.invoice_alert_routes.manage');
      const row = (
        await c.query(
          'select * from invoice_alert_route_versions where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and active_role=$4 and request_id=$5',
          [...scope(r), r.user.sub, r.user.activeRole, parse(uuid, r.params.id)],
        )
      ).rows[0];
      if (!row) throw fail(404, 'INVOICE_NOTICE_UNCONFIRMED', 'Original route receipt is unavailable.');
      return { ...envelope(r), route: routeView(row) };
    }),
  );
  router.get(
    '/policy-receipts/:id',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      await authorize(c, r, 'commercial.invoice_export.configure');
      const row = (
        await c.query(
          'select *,effective_from::text effective_from from invoice_export_notice_policies where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and active_role=$4 and request_id=$5',
          [...scope(r), r.user.sub, r.user.activeRole, parse(uuid, r.params.id)],
        )
      ).rows[0];
      if (!row) throw fail(404, 'INVOICE_NOTICE_UNCONFIRMED', 'Original policy receipt is unavailable.');
      await requireMilestoneScope(c, r, row.engagement_id);
      return { ...envelope(r), policy: policyView(row) };
    }),
  );
  router.get(
    '/routes',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      await authorize(c, r, 'integrations.invoice_alert_routes.manage');
      const v = await c.query(
        'select * from invoice_alert_route_versions where organization_id=$1 and legal_entity_id=$2 order by route_key,sequence',
        [...scope(r)],
      );
      return { ...envelope(r), routes: v.rows.map(routeView) };
    }),
  );
  router.post(
    '/routes',
    handle(true, async (c, r) => {
      const d = parse(
        body
          .extend({
            routeKey: uuid,
            expectedLatestId: uuid.nullable(),
            label: z.string().trim().min(1).max(200),
            active: z.boolean(),
            routeKind: z.enum(['INTERNAL_OUTBOX', 'OPS_HTTPS']).optional(),
          })
          .strict(),
        r.body,
      );
      if (d.expectedOwnerKey !== workApprovalOwner(r))
        throw fail(409, 'INVOICE_NOTICE_CONTEXT', 'Account or scope changed.');
      await authorize(c, r, 'integrations.invoice_alert_routes.manage');
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-alert-route:${scope(r).join(':')}:${d.routeKey}`,
      ]);
      const fp = fingerprint(d),
        prior = (
          await c.query(
            'select * from invoice_alert_route_versions where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and request_id=$4',
            [...scope(r), r.user.sub, d.requestId],
          )
        ).rows[0];
      if (prior) {
        if (prior.request_fingerprint !== fp || prior.active_role !== r.user.activeRole)
          throw fail(409, 'INVOICE_NOTICE_KEY', 'Original route request differs.');
        return { ...envelope(r), route: routeView(prior), replayed: true };
      }
      const last =
        (
          await c.query(
            'select * from invoice_alert_route_versions where organization_id=$1 and legal_entity_id=$2 and route_key=$3 order by sequence desc limit 1',
            [...scope(r), d.routeKey],
          )
        ).rows[0] ?? null;
      if ((last?.id ?? null) !== d.expectedLatestId)
        throw fail(409, 'INVOICE_NOTICE_STALE', 'Alert route version changed.');
      const routeKind = d.routeKind ?? 'INTERNAL_OUTBOX';
      const external = routeKind === 'OPS_HTTPS';
      const destinationHash = external
        ? (!d.active && last?.destination_hash) || o.operationalRoute?.destinationHash
        : null;
      if (external) {
        const {rows:[schema]} = await c.query("select to_regclass('public.invoice_export_operational_alert_attempts') as ready");
        if (!destinationHash || !schema.ready)
          throw fail(409, 'INVOICE_ALERT_ROUTE_UNAVAILABLE', 'Apply the operational alert migration and configure the deployment HTTPS receiver before saving this route.');
      }
      const id = randomUUID();
      const auditEnabled = await context(c, r, id, destinationHash);
      const x = (
        await c.query(
          `insert into invoice_alert_route_versions(
            id,organization_id,legal_entity_id,route_key,sequence,previous_id,route_kind,label,active,actor_id,
            active_role,request_id,request_fingerprint,reason,operation_id${external ? ',destination_hash' : ''}
          ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15${external ? ',$16' : ''}) returning *`,
          [
            id,
            ...scope(r),
            d.routeKey,
            (last?.sequence ?? 0) + 1,
            last?.id ?? null,
            routeKind,
            d.label,
            d.active,
            r.user.sub,
            r.user.activeRole,
            d.requestId,
            fp,
            d.reason,
            r.operationId,
            ...(external ? [destinationHash] : []),
          ],
        )
      ).rows[0];
      await o.audit(c, r, {
        module: 'Invoice Export Notifications',
        action: 'Configure Alert Route',
        entityType: 'InvoiceAlertRoute',
        entityId: id,
        ...(await auditValues(c, r, id, 'route', auditEnabled, {routeId:id,routeKey:x.route_key})),
        reason: 'Scoped alert-route configuration.',
        details: routeKind === 'OPS_HTTPS' ? 'Pinned the configured HTTPS receiver.' : 'Saved a scoped internal outbox route.',
      });
      return { ...envelope(r), route: routeView(x), replayed: false };
    }),
  );
  router.get(
    '/policies',
    handle(false, async (c, r) => {
      const d = parse(z.object({ engagementId: z.string().trim().min(1).max(200) }).strict(), r.query);
      await authorize(c, r, 'commercial.invoice_export.configure');
      await requireMilestoneScope(c, r, d.engagementId);
      const v = await c.query(
        'select *,effective_from::text effective_from from invoice_export_notice_policies where organization_id=$1 and legal_entity_id=$2 and engagement_id=$3 order by sequence',
        [...scope(r), d.engagementId],
      );
      return { ...envelope(r), policies: v.rows.map(policyView) };
    }),
  );
  router.post(
    '/policies',
    handle(true, async (c, r) => {
      const d = parse(
        body
          .extend({
            expectedLatestId: uuid.nullable(),
            effectiveFrom: z.string().date(),
            definition: z.unknown(),
          })
          .strict(),
        r.body,
      );
      if (d.expectedOwnerKey !== workApprovalOwner(r))
        throw fail(409, 'INVOICE_NOTICE_CONTEXT', 'Account or scope changed.');
      if (!validInvoiceExportNotificationPolicy(d.definition))
        throw fail(400, 'INVOICE_NOTICE_INPUT', 'Explicit valid policy is required.');
      await authorize(c, r, 'commercial.invoice_export.configure');
      const p = d.definition;
      await requireMilestoneScope(c, r, p.engagementId);
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-notice-policy:${scope(r).join(':')}:${p.engagementId}`,
      ]);
      const fp = fingerprint(d),
        prior = (
          await c.query(
            'select *,effective_from::text effective_from from invoice_export_notice_policies where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and request_id=$4',
            [...scope(r), r.user.sub, d.requestId],
          )
        ).rows[0];
      if (prior) {
        if (prior.request_fingerprint !== fp || prior.active_role !== r.user.activeRole)
          throw fail(409, 'INVOICE_NOTICE_KEY', 'Original policy request differs.');
        return { ...envelope(r), policy: policyView(prior), replayed: true };
      }
      const last =
        (
          await c.query(
            'select *,effective_from::text effective_from from invoice_export_notice_policies where organization_id=$1 and legal_entity_id=$2 and engagement_id=$3 order by sequence desc limit 1',
            [...scope(r), p.engagementId],
          )
        ).rows[0] ?? null;
      if ((last?.id ?? null) !== d.expectedLatestId)
        throw fail(409, 'INVOICE_NOTICE_STALE', 'Policy version changed.');
      const id = randomUUID();
      const auditEnabled = await context(c, r, id);
      const x = (
        await c.query(
          'insert into invoice_export_notice_policies(id,organization_id,legal_entity_id,engagement_id,sequence,previous_id,effective_from,route_id,finance_owner_id,finance_owner_role,integration_admin_id,integration_admin_role,definition,actor_id,active_role,request_id,request_fingerprint,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19)returning *,effective_from::text effective_from',
          [
            id,
            ...scope(r),
            p.engagementId,
            (last?.sequence ?? 0) + 1,
            last?.id ?? null,
            d.effectiveFrom,
            p.alertRouteId,
            p.financeOwner.userId,
            p.financeOwner.role,
            p.integrationAdmin.userId,
            p.integrationAdmin.role,
            JSON.stringify(p),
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
        module: 'Invoice Export Notifications',
        action: 'Configure Invoice Notification',
        entityType: 'InvoiceExportNoticePolicy',
        entityId: id,
        ...(await auditValues(c, r, id, 'policy', auditEnabled, {policyId:id,engagementId:x.engagement_id,routeId:x.route_id})),
        reason: 'Scoped invoice notification configuration.',
        details: 'Explicit relationships and sanitized versioned templates.',
      });
      return { ...envelope(r), policy: policyView(x), replayed: false };
    }),
  );
  return router;
};
