import {recordInvoiceOccupancyConflict} from './occupancy-conflict.mjs';
import {recordReconciliationControlFailure} from './reconciliation-health.mjs';
import {cancelInvoiceReview} from './cancel-review.mjs';
import {
  MILESTONE_RECONCILIATION_VERSION,
  RECONCILIATION_VERSION,
  SIGNED_DECIMAL,
  reconciliationToken,
  reconciliationCsv,
  portfolioReconciliationCsv,
} from './reconciliation-csv.mjs';
import { readChargeBalances, readChargeControls, readChargeUnbatchedAging } from './charge-reconciliation.mjs';
import {unbatchedAgingPolicy} from './unbatched-aging.mjs';
import {addPortfolioBaseCurrency, portfolioCurrencyInput, validPortfolioCurrencyInput} from './reconciliation-base-currency.mjs';
import { combinePortfolioReconciliation, portfolioSummary, readBillingReconciliation, readPortfolioReconciliation } from './reconciliation.mjs';
import { milestoneBatchModel } from '../invoice-approval/milestone-batch.mjs';
import { assertDraftSourceAccess } from './source-access.mjs';
import { invoiceOwnerChoices } from './owner-choices.mjs';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { loadMilestoneInvoiceItem, milestoneInvoiceAcquisitionAllowed } from './milestone-source.mjs';
import { capacityCanonical, capacityHash } from '../planning/worker-capacity-service.mjs';
import { assertCommercialAuthority } from '../commercial-drafting/service.mjs';
import { lockCommercialLifecycle } from '../commercial-drafting/project-mutation.mjs';
import { scopedCapacityWorker } from '../planning/worker-capacity-service.mjs';
import { workApprovalOwner } from '../approvals/work-approval-service.mjs';
import { validInvoiceDraft, invoiceItemMatches } from '../../../shared/invoice-batch-draft.mjs';
import {chargeCurrentFunction, contractChargeGrant, contractChargeSources} from './contract-charge-sources.mjs';
const serviceGrant=contractChargeGrant('MANAGED_SERVICE_UNIT');
const periodIssueGrant=contractChargeGrant('MANAGED_SERVICE_PERIOD');
const retainerGrant=contractChargeGrant('RETAINER_PERIOD');
const isContractCharge=source=>contractChargeSources.some(row=>row.source===source);
const portfolioSources = ['time_and_materials', 'milestone', ...contractChargeSources.map(({path}) => path)];
const uuid = z.string().uuid(),
  id = z.string().trim().min(1).max(200),
  reason = z.string().trim().min(3).max(1000),
  key = z.string().regex(/^[a-f0-9]{64}$/),
  count = z.number().int().min(0).max(1000000),
  fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code }),
  scope = (r) => [r.organizationScope.organizationId, r.organizationScope.legalEntityId],
  fingerprint = (x) => capacityHash(capacityCanonical(x));
const OCCUPANCY_CONFLICT = {
  code:'INVOICE_DRAFT_CONFLICT',
  error:'Current draft, owner, item or scope changed. Reload.',
};
const parse = (schema, value) => {
  const x = schema.safeParse(value);
  if (!x.success) throw fail(400, 'INVOICE_DRAFT_INVALID', 'Provide explicit valid draft inputs.');
  return x.data;
};
const fence = (r, k) => {
  if (workApprovalOwner(r) !== k)
    throw fail(409, 'INVOICE_DRAFT_CONTEXT', 'Account, role or scope changed. Reload.');
};
const batchFields = `coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT') as "sourceType",b.id,b.client_id as "clientId",b.contract_id as "contractId",b.engagement_id as "engagementId",b.currency,b.period_start::text as "periodStart",b.period_end::text as "periodEnd",b.period_basis as "periodBasis",b.owner_user_id as "ownerUserId",b.owner_role as "ownerRole",b.preparer_user_id as "preparerUserId",b.preparer_role as "preparerRole",b.request_id as "requestId",b.reason,b.created_at as "createdAt"`;
const lineFields = `l.id,l.batch_id as "batchId",l.sequence,l.item_id as "itemId",l.item_version as "itemVersion",l.event_id as "eventId",l.snapshot_id as "snapshotId",coalesce(to_jsonb(l)->>'source_type','TM_SNAPSHOT') as "sourceType",l.currency,l.amount::text,l.billing_evidence as evidence,l.actor_id as "actorId",l.active_role as "activeRole",l.request_id as "requestId",l.reason,l.created_at as "createdAt"`;
const batchView = (x) => {
  if (['MILESTONE_ACCEPTANCE','FIXED_FEE_INSTALLMENT','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD'].includes(x.sourceType)) return x;
  if (x.sourceType === 'TM_SNAPSHOT') {
    const { sourceType: _, ...legacy } = x;
    return legacy;
  }
  throw fail(503, 'INVOICE_DRAFT_UNCONFIRMED', 'Invoice batch source could not be confirmed.');
};
const lineView = (x) => {
  if (['MILESTONE_ACCEPTANCE','FIXED_FEE_INSTALLMENT','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD'].includes(x.sourceType) && x.snapshotId === null) return x;
  if (x.sourceType === 'TM_SNAPSHOT' && typeof x.snapshotId === 'string') {
    const { sourceType: _, ...legacy } = x;
    return legacy;
  }
  throw fail(503, 'INVOICE_DRAFT_UNCONFIRMED', 'Invoice line source could not be confirmed.');
};
const cancellationFields = `c.id,c.batch_id as "batchId",c.expected_line_count as "expectedLineCount",c.actor_id as "actorId",c.active_role as "activeRole",c.request_id as "requestId",c.reason,c.created_at as "createdAt"`;
export const createInvoiceDraftRouter = (o) => {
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
      begun = false,
      sessionLock = null,
      discard = false;
    try {
      c = await o.pool.connect();
      if (write === 'snapshot') {
        const requestId = parse(uuid, r.body?.requestId).toLowerCase();
        sessionLock = `tm-reconciliation-export:${scope(r).join(':')}:${r.user.sub}:${requestId}`;
        await c.query('select pg_advisory_lock(hashtextextended($1,0))', [sessionLock]);
      }
      await c.query(write === true ? 'begin' : 'begin isolation level repeatable read');
      begun = true;
      if (write === true) await lockCommercialLifecycle(c,r.organizationScope);
      const { reconciliationFailure, ...result } = await fn(c, r);
      await c.query('commit');
      begun = false;
      // Report the observation after releasing the report snapshot so a logging failure cannot invalidate it.
      if (reconciliationFailure)
        await recordReconciliationControlFailure(c, r, reconciliationFailure).catch(error => o.logError?.(error));
      if (result.occupancyConflict) return res.status(409).json(result.occupancyConflict);
      res.status(write && !result.replayed ? 201 : 200).json(result);
    } catch (e) {
      if (begun) await c.query('rollback').catch(() => {});
      if (e.statusCode) res.status(e.statusCode).json({ code: e.code, error: e.message });
      else if (e.code === 'IPD01') res.status(409).json({
        code:'INVOICE_PROVIDER_PENDING',error:'Reconcile the pending provider delivery before cancellation.',
      });
      else if (['IDR01', 'IDR02', 'IDR03', 'IBA02', '23505', '23514', '40001', '40P01'].includes(e.code))
        res.status(e.code === 'IDR01' ? 403 : 409).json({
          code: e.code === 'IDR01' ? 'INVOICE_DRAFT_AUTHORITY' : 'INVOICE_DRAFT_CONFLICT',
          error: OCCUPANCY_CONFLICT.error,
        });
      else {
        o.logError?.(e);
        res.status(503).json({
          code: 'INVOICE_DRAFT_UNCONFIRMED',
          error: 'The operation could not be confirmed. Read the original receipt.',
        });
      }
    } finally {
      if (c && sessionLock)
        try {
          await c.query('select pg_advisory_unlock(hashtextextended($1,0))', [sessionLock]);
        } catch {
          discard = true;
        }
      c?.release(discard);
    }
  };
  const envelope = async (c, r) => ({
    ownerKey: workApprovalOwner(r),
    actorUserId: r.user.sub,
    activeRole: r.user.activeRole,
    organizationId: r.organizationScope.organizationId,
    legalEntityId: r.organizationScope.legalEntityId,
    serverDate: (await c.query("select to_char((clock_timestamp() at time zone 'UTC')::date,'YYYY-MM-DD') d"))
      .rows[0].d,
  });
  const authorize = async (c, r, kind = 'view', extras = [], chargeReports = []) => {
    const keys = [
        'commercial.contracts.view',
        'commercial.tm_billing.view',
        'commercial.invoice_drafts.view',
        'employees.view',
        'notifications.view',
        ...(kind === 'view' ? [] : ['commercial.invoice_drafts.' + kind]),
        ...extras,
      ].sort(),
      lockedKeys = [...keys, ...chargeReports.flatMap(report => [report.reportPermission, report.permission])].sort(),
      held = await c.query(
        'select 1 from user_organization_scopes where user_id=$1 and organization_id=$2 and legal_entity_id=$3 and active for share',
        [r.user.sub, ...scope(r)],
      );
    if (!held.rowCount) throw fail(403, 'INVOICE_DRAFT_AUTHORITY', 'Current scope unavailable.');
    await c.query(
      'select permission_key from role_permissions where role_name=$1 and permission_key=any($2::text[]) order by permission_key for share',
      [r.user.activeRole, lockedKeys],
    );
    await c.query(
      'select permission_key from user_permission_grants where user_id=$1 and permission_key=any($2::text[]) order by permission_key for share',
      [r.user.sub, lockedKeys],
    );
    for (const k of keys) await assertCommercialAuthority(c, r, k);
    for (const chargeReport of chargeReports) {
      try {
        await assertCommercialAuthority(c, r, chargeReport.reportPermission);
      } catch (error) {
        if (error.code !== 'COMMERCIAL_PERMISSION_DENIED') throw error;
        await assertCommercialAuthority(c, r, chargeReport.permission);
      }
    }
  };
  const context = async (c, r, batchId, lineId = null, cancellationId = null, expectedLineCount = null, priorState = null) => {
    const { rows: [{ available }] } = await c.query(
      "select exists(select 1 from schema_migrations where id='201_wos06_invoice_draft_lifecycle_audit') as available",
    );
    await c.query("select set_config('workos.invoice_draft_context',$1,true)", [
      JSON.stringify({
        organizationId: scope(r)[0],
        legalEntityId: scope(r)[1],
        actorId: r.user.sub,
        activeRole: r.user.activeRole,
        operationId: r.operationId,
        batchId,
        lineId,
        cancellationId,
        expectedLineCount,
        ...(available ? { draftAuditVersion: 1, priorState } : {}),
      }),
    ]);
    return available;
  };
  const worker = async (c, r, snapshotId, lock = false) => {
    const row = (
      await c.query(
        'select h.employee_id from commercial_tm_valuations v join work_submission_evidence s on s.id=v.submission_id join timesheets h on h.id=s.timesheet_id where v.id=$1 and v.organization_id=$2 and v.legal_entity_id=$3',
        [snapshotId, ...scope(r)],
      )
    ).rows[0];
    if (!row) throw fail(404, 'INVOICE_DRAFT_SOURCE', 'Scoped source unavailable.');
    await scopedCapacityWorker(c, r, row.employee_id, o.buildEmployeeScopeWhere, lock);
    return row.employee_id;
  };
  const batch = async (c, r, batchId, lock = false) => {
    const row = (
      await c.query(
        `select ${batchFields},invoice_draft_owner_current(b) as "ownerCurrent",invoice_batch_governed_state(b.id) as state from invoice_draft_batches b where b.id=$1 and b.organization_id=$2 and b.legal_entity_id=$3${lock ? ' for update of b' : ''}`,
        [batchId, ...scope(r)],
      )
    ).rows[0];
    if (!row) throw fail(404, 'INVOICE_DRAFT_SOURCE', 'Scoped draft unavailable.');
    if (isContractCharge(row.sourceType)) {
      await assertCommercialAuthority(c,r,contractChargeGrant(row.sourceType));
      return batchView(row);
    }
    const isMilestone = await milestoneBatchModel(c, r, batchId);
    if (isMilestone !== (row.sourceType === 'MILESTONE_ACCEPTANCE'))
      throw fail(409, 'INVOICE_DRAFT_SOURCE', 'Invoice batch source does not match its engagement.');
    await assertDraftSourceAccess(c, r, batchId, isMilestone, snapshotId => worker(c, r, snapshotId, lock));
    return batchView(row);
  };
  const lines = async (c, batchId) =>
    (
      await c.query(
        `select ${lineFields} from invoice_draft_lines l where l.batch_id=$1 order by l.sequence`,
        [batchId],
      )
    ).rows.map(lineView);
  // Called in the inspection's repeatable-read snapshot, or after locking the batch for cancellation.
  const cancellationObservation = async (c, r, batchId) => {
    const row = (
      await c.query(
        `
      select invoice_batch_governed_state(b.id) as state, invoice_draft_owner_current(b) as owner_current,
        invoice_batch_lineage_hash(b.id) as lineage, review.id as review_id,
        (select t.id from invoice_batch_approval_transitions t where t.instance_id=review.id
          order by t.sequence desc limit 1) as decision_id,
        (select x.id from invoice_batch_approval_invalidations x where x.instance_id=review.id) as invalidation_id
      from invoice_draft_batches b left join lateral (
        select i.id from invoice_batch_approval_instances i where i.batch_id=b.id order by i.sequence desc limit 1
      ) review on true where b.id=$1`,
        [batchId],
      )
    ).rows[0];
    return { ...row, token: fingerprint({ batchId, owner: workApprovalOwner(r), ...row }) };
  };
  const detail = async (c, r, b) => {
    const records = await lines(c, b.id),
      total = (
        await c.query(
          'select count(*)::int as "lineCount",trim_scale(coalesce(sum(amount),0))::text as amount from invoice_draft_lines where batch_id=$1',
          [b.id],
        )
      ).rows[0],
      cancel =
        (
          await c.query(
            `select ${cancellationFields} from invoice_draft_cancellations c where c.batch_id=$1`,
            [b.id],
          )
        ).rows[0] ?? null;
    return { ...(await envelope(c, r)), batch: b, lines: records, total, cancellation: cancel };
  };
  const item = async (c, r, itemId, lock = false, batchId) => {
    const kind = (
      await c.query(
        "select coalesce(to_jsonb(item)->>'source_type','TM_SNAPSHOT') source_type from approved_unbilled_items item where item.id=$1 and item.organization_id=$2 and item.legal_entity_id=$3",
        [itemId, ...scope(r)],
      )
    ).rows[0];
    if (isContractCharge(kind?.source_type)) {
      await assertCommercialAuthority(c,r,contractChargeGrant(kind.source_type));
      if (lock && kind.source_type==='FIXED_FEE_INSTALLMENT') await c.query(
        `select lock_fixed_fee_source_workers(ev) from approved_unbilled_items i join billing_eligibility_events ev on ev.id=i.event_id
          where i.id=$1 and i.organization_id=$2 and i.legal_entity_id=$3`,[itemId,...scope(r)]);
      const currentFunction=chargeCurrentFunction(kind.source_type);
      const {rows:[source]}=await c.query(`select i.version as "itemVersion",ev.id as "eventId",ev.currency,ev.amount::text,
        ev.billing_evidence as evidence,${currentFunction}(b,i.id,$4,$5) as current
        from approved_unbilled_items i join billing_eligibility_events ev on ev.id=i.event_id
        join invoice_draft_batches b on b.id=$6 and b.organization_id=i.organization_id and b.legal_entity_id=i.legal_entity_id
        where i.id=$1 and i.organization_id=$2 and i.legal_entity_id=$3 and i.source_type=$7`,
        [itemId,...scope(r),r.user.sub,r.user.activeRole,batchId,kind.source_type]);
      if (!source) throw fail(404,'INVOICE_DRAFT_SOURCE','Registered charge unavailable.');
      return {...source,sourceType:kind.source_type,snapshotId:null};
    }
    if (kind?.source_type === 'MILESTONE_ACCEPTANCE')
      return loadMilestoneInvoiceItem(c, r, batchId, itemId, lock);
    if (kind?.source_type !== 'TM_SNAPSHOT')
      throw fail(404, 'INVOICE_DRAFT_SOURCE', 'Scoped approved-unbilled item unavailable.');
    const x = (
      await c.query(
        `select item.id as "itemId",item.version as "itemVersion",ev.id as "eventId",ev.client_id as "clientId",ev.contract_id as "contractId",ev.engagement_id as "engagementId",ev.currency,ev.eligible_on::text as "eligibleOn",ev.amount::text,ev.snapshot_id as "snapshotId",ev.billing_evidence as evidence,ev.billing_evidence->>'workDate' as "workDate",tm_billing_source_valid(ev.organization_id,ev.legal_entity_id,ev.engagement_id,ev.snapshot_id) as current from approved_unbilled_items item join billing_eligibility_events ev on ev.id=item.event_id where item.id=$1 and item.organization_id=$2 and item.legal_entity_id=$3${lock ? ' for share of item,ev' : ''}`,
        [itemId, ...scope(r)],
      )
    ).rows[0];
    if (!x) throw fail(404, 'INVOICE_DRAFT_SOURCE', 'Scoped approved-unbilled item unavailable.');
    await worker(c, r, x.snapshotId, lock);
    return x;
  };
  const audit = async (c, r, action, entityId, legacyReceipt, stateAudit, before, after) =>
    o.audit(c, r, {
      module: 'Invoice Draft',
      action,
      entityType: 'InvoiceDraft',
      entityId,
      oldValue: stateAudit ? before : undefined,
      newValue: stateAudit ? { ...legacyReceipt, ...after } : legacyReceipt,
      reason: 'Scoped invoice draft operation retained.',
      details: 'No cost, invoice issuance, provider delivery or ledger posting.',
    });
  const bodyBase = { expectedOwnerKey: key, requestId: uuid, reason };
  router.get(
    '/owner-choices',
    handle(false, async (c, r) => {
      const input = parse(z.object({
        engagementId: id,
        period: z.enum(['true', 'false']).transform(x => x === 'true'),
        search: z.string().trim().max(100),
        after: uuid.optional(),
      }).strict(), r.query);
      await authorize(c, r, 'prepare');
      const choices = await invoiceOwnerChoices(c, r, input, o.buildEmployeeScopeWhere, fail);
      return {...await envelope(c, r), ...choices};
    }),
  );
  router.post(
    '/batches',
    handle(true, async (c, r) => {
      const d = parse(
        z.object({ ...bodyBase, definition: z.unknown().refine(validInvoiceDraft) }).strict(),
        r.body,
      );
      fence(r, d.expectedOwnerKey);
      await authorize(c, r, 'prepare');
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-draft-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      const digest = fingerprint(d),
        old = (
          await c.query(
            'select id,request_fingerprint,preparer_role from invoice_draft_batches where organization_id=$1 and legal_entity_id=$2 and preparer_user_id=$3 and request_id=$4',
            [...scope(r), r.user.sub, d.requestId],
          )
        ).rows[0];
      if (old) {
        if (old.request_fingerprint !== digest || old.preparer_role !== r.user.activeRole)
          throw fail(409, 'INVOICE_DRAFT_KEY', 'Original draft request differs.');
        return { ...(await detail(c, r, await batch(c, r, old.id))), replayed: true };
      }
      const v = d.definition,
        id = randomUUID(),
        engagement = (
          await c.query(
            'select model from commercial_engagements where organization_id=$1 and legal_entity_id=$2 and id=$3 for share',
            [...scope(r), v.engagementId],
          )
        ).rows[0];
      if (!engagement || !['time_and_materials','milestone','fixed_fee','retainer','managed_service'].includes(engagement.model))
        throw fail(404, 'INVOICE_DRAFT_SOURCE', 'Scoped billing engagement unavailable.');
      if (v.sourceType && engagement.model!=='managed_service') throw fail(409,'INVOICE_DRAFT_SOURCE','Fixed-period charges require a managed-service engagement.');
      if (['retainer','fixed_fee','managed_service'].includes(engagement.model)) {
        await assertCommercialAuthority(c,r,v.sourceType==='MANAGED_SERVICE_PERIOD'?periodIssueGrant:engagement.model==='managed_service'?serviceGrant:engagement.model==='retainer'?retainerGrant:'commercial.fixed_fee_eligibility.issue');
        if (v.periodBasis !== 'ELIGIBLE_DATE') throw fail(409,'INVOICE_DRAFT_SOURCE','Contract charges use the eligibility date.');
      }
      if (engagement.model === 'milestone') {
        await assertCommercialAuthority(c, r, 'commercial.milestone_billing.view');
        if (v.periodBasis !== 'ELIGIBLE_DATE')
          throw fail(409, 'INVOICE_DRAFT_SOURCE', 'Milestone batches use their explicit eligibility date.');
      }
      const stateAudit = await context(c, r, id);
      const args = [
        id,
        ...scope(r),
        v.clientId,
        v.contractId,
        v.engagementId,
        v.currency,
        v.periodStart,
        v.periodEnd,
        v.periodBasis,
        v.ownerUserId,
        v.ownerRole,
        r.user.sub,
        r.user.activeRole,
        d.requestId,
        digest,
        d.reason,
        r.operationId,
      ];
      if (engagement.model !== 'time_and_materials')
        await c.query(
          "insert into invoice_draft_batches(id,organization_id,legal_entity_id,client_id,contract_id,engagement_id,currency,period_start,period_end,period_basis,owner_user_id,owner_role,preparer_user_id,preparer_role,request_id,request_fingerprint,reason,operation_id,source_type)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)",
          [...args,v.sourceType==='MANAGED_SERVICE_PERIOD'?v.sourceType:engagement.model==='managed_service'?'MANAGED_SERVICE_UNIT':engagement.model==='milestone'?'MILESTONE_ACCEPTANCE':engagement.model==='retainer'?'RETAINER_PERIOD':'FIXED_FEE_INSTALLMENT'],
        );
      else
        await c.query(
          `insert into invoice_draft_batches(id,organization_id,legal_entity_id,client_id,contract_id,engagement_id,currency,period_start,period_end,period_basis,owner_user_id,owner_role,preparer_user_id,preparer_role,request_id,request_fingerprint,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
          args,
        );
      const saved = await batch(c, r, id);
      await audit(c, r, 'Create Draft', id, { batchId: id }, stateAudit,
        { state: null, reservedLineCount: 0 },
        { state: saved.state, reservedLineCount: 0, sourceType: saved.sourceType ?? 'TM_SNAPSHOT',
          ownerUserId: saved.ownerUserId, ownerRole: saved.ownerRole });
      return { ...(await detail(c, r, saved)), replayed: false };
    }),
  );
  router.get(
    '/batches',
    handle(false, async (c, r) => {
      const q = parse(z.object({ after: uuid.optional() }).strict(), r.query);
      await authorize(c, r);
      let milestoneAccess = false;
      try {
        await assertCommercialAuthority(c, r, 'commercial.milestone_billing.view');
        milestoneAccess = true;
      } catch (e) {
        if (e.code !== 'COMMERCIAL_PERMISSION_DENIED') throw e;
      }
      let periodAccess=false;
      try {await assertCommercialAuthority(c,r,periodIssueGrant);periodAccess=true;} catch(e){if(e.code!=='COMMERCIAL_PERMISSION_DENIED') throw e;}
      let serviceAccess=false;
      try { await assertCommercialAuthority(c,r,serviceGrant); serviceAccess=true; }
      catch(e) { if(e.code!=='COMMERCIAL_PERMISSION_DENIED') throw e; }
      let retainerAccess=false;
      try { await assertCommercialAuthority(c,r,retainerGrant); retainerAccess=true; }
      catch (e) { if (e.code!=='COMMERCIAL_PERMISSION_DENIED') throw e; }
      let fixedAccess=false;
      try { await assertCommercialAuthority(c,r,'commercial.fixed_fee_eligibility.issue'); fixedAccess=true; }
      catch (e) { if (e.code!=='COMMERCIAL_PERMISSION_DENIED') throw e; }
      const args = [...scope(r)],
        workerWhere = o.buildEmployeeScopeWhere(r, args, 'worker');
      args.push(q.after ?? null);
      const afterParam = args.length;
      args.push(periodAccess,serviceAccess,retainerAccess,milestoneAccess,fixedAccess);
      const rows = (
        await c.query(
          `select ${batchFields},invoice_draft_owner_current(b) as "ownerCurrent",invoice_batch_governed_state(b.id) as state from invoice_draft_batches b where b.organization_id=$1 and b.legal_entity_id=$2 and ($${afterParam}::uuid is null or b.id>$${afterParam}::uuid) and (coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT')='TM_SNAPSHOT' or (coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT')='MANAGED_SERVICE_PERIOD' and $${args.length-4}::boolean) or (coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT')='MANAGED_SERVICE_UNIT' and $${args.length-3}::boolean) or (coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT')='RETAINER_PERIOD' and $${args.length-2}::boolean) or (coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT')='MILESTONE_ACCEPTANCE' and $${args.length-1}::boolean) or (coalesce(to_jsonb(b)->>'source_type','TM_SNAPSHOT')='FIXED_FEE_INSTALLMENT' and $${args.length}::boolean)) and not exists(select 1 from invoice_draft_lines l join commercial_tm_valuations v on v.id=l.snapshot_id join work_submission_evidence s on s.id=v.submission_id join timesheets h on h.id=s.timesheet_id left join employees worker on worker.id=h.employee_id where l.batch_id=b.id and not coalesce((${workerWhere}),false)) order by b.id limit 51`,
          args,
        )
      ).rows;
      return {
        ...(await envelope(c, r)),
        batches: rows.slice(0, 50).map(batchView),
        nextAfter: rows.length > 50 ? rows[49].id : null,
      };
    }),
  );
  const reportScope = (r) => ({ organizationId: scope(r)[0], legalEntityId: scope(r)[1] });
  const report = async (c, r, engagementId) => {
    const source = (
      await c.query(
        'select model from commercial_engagements where organization_id=$1 and legal_entity_id=$2 and id=$3',
        [...scope(r), engagementId],
      )
    ).rows[0];
    if (!source || !['milestone', 'time_and_materials'].includes(source.model))
      throw fail(404, 'BILLING_REPORT_SOURCE', 'Scoped billing engagement unavailable.');
    const milestone = source.model === 'milestone';
    if (milestone) await assertCommercialAuthority(c, r, 'commercial.milestone_billing.view');
    const value = {
      ...(await readBillingReconciliation(c, r, engagementId, o, source.model)),
      version: milestone ? MILESTONE_RECONCILIATION_VERSION : RECONCILIATION_VERSION,
    };
    return { ...value, reportToken: reconciliationToken(reportScope(r), value) };
  };
  const reportResult = async (c, r, value, issue) => {
    const context = await envelope(c, r);
    return {
      ...context,
      ...value,
      ...(issue ? { reconciliationFailure: { ...issue, serverDate: context.serverDate } } : {}),
    };
  };
  const chargeReportFromPath = path => contractChargeSources.find(charge => charge.path === path);
  const authorizeReconciliation = (c, r, path, exporting = false, baseCurrency = false) => {
    const extras = ['commercial.invoice_export.view'];
    if (exporting) extras.push('reports.export');
    if (baseCurrency) extras.push('settings.manage');
    if (path === 'all' || path === 'both' || path === 'milestone') extras.push('commercial.milestone_billing.view');
    const charge = chargeReportFromPath(path);
    const reports = path === 'all' ? contractChargeSources : charge ? [charge] : [];
    return authorize(c, r, 'view', extras, reports);
  };
  for (const {path,source,model} of contractChargeSources) {
    router.get('/reconciliation/'+path, handle(false, async (c,r) => {
      const {engagementId,controls} = parse(z.object({engagementId:id,controls:z.literal('1').optional()}).strict(),r.query);
      await authorizeReconciliation(c, r, path);
      const rows = await readChargeBalances(c,scope(r),engagementId,source,model);
      if (!rows) throw fail(404,'BILLING_REPORT_SOURCE','Scoped billing engagement unavailable.');
      const balances = source==='FIXED_FEE_INSTALLMENT'
        ? rows.map(({charges,...row})=>({...row,installments:charges})) : rows;
      const checks = controls ? await readChargeControls(c, scope(r), engagementId, source) : null;
      return reportResult(c, r, { engagementId, balances, ...(checks ? { controls: checks } : {}) },
        checks?.some(check => check.exceptions > 0)
          ? { reportKind: 'engagement', sourceType: source, selection: [engagementId] }
          : null);
    }));
  }
  const portfolioFilters = {
    start: z.string().date(),
    end: z.string().date(),
    source: z.enum(['all', 'both', ...portfolioSources]),
    ...portfolioCurrencyInput,
    agingAfter: z.string().length(47).refine(value => {
      const [date, item] = value.split('/');
      return z.string().date().safeParse(date).success && uuid.safeParse(item).success;
    }).transform(value => value.toLowerCase()).optional(),
  };

  const readPortfolioSource = async (c,r,filters,includeToken,policy) => {
    const charge=chargeReportFromPath(filters.source);
    if (!charge) return readPortfolioReconciliation(c,r,o,filters,includeToken,policy);
    const {path,source,model}=charge;
    const balances=await readChargeBalances(c,scope(r),null,source,model,filters);
    const checks=await readChargeControls(c,scope(r),null,source,filters,includeToken);
    const totals=balances.flatMap(row=>[
      ...(row.charges?[{currency:row.currency,status:row.status+' charges',lineCount:row.charges,amount:row.gross}]:[]),
      ...(row.credits?[{currency:row.currency,status:row.status+' credits',lineCount:row.credits,amount:row.adjustments}]:[]),
    ]);
    const controls=checks.map(({currency,boundary,observed,amount,expected,exceptions})=>({
      currency,boundary,lineCount:observed,amount,expected,exceptions,
    }));
    const aging=policy ? await readChargeUnbatchedAging(c,r,source,filters,policy) : null;
    const report={version:'workos.portfolio-reconciliation/1',start:filters.start,end:filters.end,source:path,totals,controls,
      exceptionCount:checks.reduce((sum,row)=>sum+row.exceptions,0),...(aging ? {aging} : {})};
    const asOf=(await c.query('select transaction_timestamp() as stamp')).rows[0].stamp;
    const lineage=checks.map(({currency,boundary,lineage_hash})=>[currency,boundary,lineage_hash]);
    const reportToken=includeToken ? capacityHash(capacityCanonical({scope:reportScope(r),...report,lineage})) : undefined;
    // Summary is a display projection. The existing CSV and its token stay unchanged.
    const summary = filters.summary ? portfolioSummary() : null;
    if (summary) for (const row of totals) summary.add(row);
    return {...report,asOf,...(summary ? {summary:summary.rows(path)} : {}),...(reportToken ? {reportToken} : {})};
  };
  const portfolioReport = async (c,r,filters,includeToken) => {
    const policy=await unbatchedAgingPolicy(c,o.unbatchedMaxAgeDays,filters.agingAfter);
    if (filters.agingAfter && !policy)
      throw fail(409,'BILLING_AGING_POLICY_NOT_CONFIGURED','The buyer aging policy is unconfigured. Reload the report.');
    if (filters.source !== 'all') return readPortfolioSource(c,r,filters,includeToken,policy);
    const reports = [];
    for (const source of portfolioSources) {
      reports.push(await readPortfolioSource(c,r,{...filters,source},includeToken,policy));
    }
    const report=combinePortfolioReconciliation(reports,includeToken);
    return filters.fxRateOn ? addPortfolioBaseCurrency(c,reportScope(r),report,filters) : report;
  };
  router.get(
    '/reconciliation/portfolio',
    handle(false, async (c, r) => {
      const q = parse(
        z
          .object({
            ...portfolioFilters,
            summary: z.literal('true').optional(),
            forExport: z.literal('true').optional(),
          })
          .strict()
          .refine((v) => v.start <= v.end && validPortfolioCurrencyInput(v)),
        r.query,
      );
      await authorizeReconciliation(c, r, q.source, false, Boolean(q.fxRateOn));
      const value = await portfolioReport(c, r, q, Boolean(q.forExport));
      return reportResult(c, r, value, value.exceptionCount > 0
        ? { reportKind: 'portfolio', sourceType: q.source, selection: [q.start, q.end] }
        : null);
    }),
  );
  router.get(
    '/reconciliation',
    handle(false, async (c, r) => {
      const q = parse(z.object({ engagementId: id }).strict(), r.query);
      await authorize(c, r, 'view', ['commercial.invoice_export.view']);
      const value = await report(c, r, q.engagementId);
      const sourceType = value.version === MILESTONE_RECONCILIATION_VERSION
        ? 'MILESTONE_ACCEPTANCE'
        : 'TM_SNAPSHOT';
      return reportResult(c, r, value, value.exceptionCount > 0
        ? { reportKind: 'engagement', sourceType, selection: [q.engagementId] }
        : null);
    }),
  );
  const exportReport = (portfolio) =>
    handle('snapshot', async (c, r) => {
      const command = {
        expectedOwnerKey: key, expectedReportToken: key, requestId: uuid, reason,
        amountEncoding: z.literal(SIGNED_DECIMAL).optional(),
      };
      const d = portfolio
        ? parse(
            z
              .object({ ...command, ...portfolioFilters })
              .strict()
              .refine((v) => v.start <= v.end && validPortfolioCurrencyInput(v)),
            r.body,
          )
        : parse(z.object({ ...command, engagementId: id }).strict(), r.body);
      fence(r, d.expectedOwnerKey);
      await authorizeReconciliation(c, r, portfolio ? d.source : null, true, Boolean(d.fxRateOn));
      const value = portfolio
        ? await portfolioReport(c, r, d, true)
        : await report(c, r, d.engagementId);
      const filters = portfolio
        ? { start: d.start, end: d.end, source: d.source, ...(d.agingAfter ? {agingAfter: d.agingAfter} : {}),
            ...(d.fxRateOn ? {fxRateOn:d.fxRateOn,fxPrecision:d.fxPrecision,fxRounding:d.fxRounding} : {}) }
        : { engagementId: d.engagementId };
      const prior = (
        await c.query(
          "select 1 from audit_logs where organization_id=$1 and legal_entity_id=$2 and user_id=$3 and module='Reports' and action in ('Export T&M Billing Reconciliation','Export Milestone Billing Reconciliation','Export Portfolio Billing Reconciliation') and lower(entity_id)=lower($4)",
          [...scope(r), r.user.sub, d.requestId],
        )
      ).rowCount;
      if (prior)
        throw fail(
          409,
          'BILLING_REPORT_ALREADY_RECORDED',
          'This report request was already recorded. Check audit history before creating another.',
        );
      if (value.reportToken !== d.expectedReportToken)
        throw fail(409, 'BILLING_REPORT_STALE', 'The report changed. Reload before exporting.');
      if (value.exceptionCount)
        throw fail(409, 'BILLING_REPORT_EXCEPTION', 'Resolve reconciliation exceptions before exporting.');
      if (value.baseCurrency && !value.baseCurrency.available)
        throw fail(409, 'BILLING_FX_INCOMPLETE', 'Configure the base currency and all required exchange rates before exporting this view.');
      const format = d.amountEncoding ? {amountEncoding: d.amountEncoding} : {};
      const csv = portfolio
          ? portfolioReconciliationCsv(reportScope(r), value, d.amountEncoding)
          : reconciliationCsv(reportScope(r), value, value.reportToken, d.amountEncoding),
        sha256 = capacityHash(csv),
        bytes = Buffer.byteLength(csv, 'utf8');
      await o.audit(c, r, {
        module: 'Reports',
        action: portfolio
          ? 'Export Portfolio Billing Reconciliation'
          : value.version === MILESTONE_RECONCILIATION_VERSION
            ? 'Export Milestone Billing Reconciliation'
            : 'Export T&M Billing Reconciliation',
        entityType: portfolio
          ? 'PortfolioBillingReconciliationExport'
          : value.version === MILESTONE_RECONCILIATION_VERSION
            ? 'MilestoneBillingReconciliationExport'
            : 'TmBillingReconciliationExport',
        entityId: d.requestId,
        newValue: {
          requestId: d.requestId,
          ...filters,
          ...format,
          version: value.version,
          asOf: new Date(value.asOf).toISOString(),
          reportToken: value.reportToken,
          artifactSha256: sha256,
          artifactBytes: bytes,
          ...(portfolio
            ? { controlCount: value.controls.length, registerStateCount: value.totals.length,
                ...(value.baseCurrency ? {baseCurrency:{target:value.baseCurrency.target,profileId:value.baseCurrency.profileId,
                  rates:value.baseCurrency.rates}} : {}),
                ...(value.aging ? {aging: {asOf: value.aging.asOf, maxAgeDays: value.aging.maxAgeDays,
                  signalCount: value.aging.signals.length, next: value.aging.next}} : {}) }
            : { itemCount: value.items.length }),
        },
        reason: d.reason,
        details: 'Scoped report download; no financial delivery or invoice state change.',
      });
      return {
        ...(await envelope(c, r)),
        requestId: d.requestId,
        ...filters,
        ...format,
        version: value.version,
        asOf: value.asOf,
        reportToken: value.reportToken,
        sha256,
        bytes,
        csv,
      };
    });
  router.post('/reconciliation/exports', exportReport(false));
  router.post('/reconciliation/portfolio/exports', exportReport(true));
  const availableCharges=(sourceType)=>handle(false,async(c,r)=>{
    const periodCharge=['MANAGED_SERVICE_PERIOD','RETAINER_PERIOD'].includes(sourceType);
    await authorize(c,r,'view',[contractChargeGrant(sourceType)]);
    const batchId=parse(uuid,r.params.id),q=parse(z.object({after:uuid.optional()}).strict(),r.query);
    const b=await batch(c,r,batchId);
    if(b.sourceType!==sourceType) throw fail(404,'INVOICE_DRAFT_SOURCE','Charge draft unavailable.');
    const {rows}=await c.query(`select i.id,ev.amount::text,ev.currency,${sourceType==='MANAGED_SERVICE_UNIT' ? "ev.billing_evidence->>'dimensionCode' as \"dimensionCode\",ev.billing_evidence->>'serviceDate' as \"serviceDate\"" : periodCharge ? "ev.billing_evidence->>'startsOn' as \"startsOn\",ev.billing_evidence->>'endsOn' as \"endsOn\"" :
        "ev.billing_evidence->>'dueOn' as \"dueOn\",(ev.billing_evidence->>'installment')::int installment"} from invoice_draft_batches b
      join billing_eligibility_events ev on ev.organization_id=b.organization_id and ev.legal_entity_id=b.legal_entity_id
        and ev.engagement_id=b.engagement_id and ev.source_type=b.source_type and ev.eligible_on between b.period_start and b.period_end
      join approved_unbilled_items i on i.event_id=ev.id
      where b.id=$1 and ($2::uuid is null or i.id>$2) and not exists(select 1 from invoice_draft_occupancies o where o.item_id=i.id)
      and ${chargeCurrentFunction(sourceType)}(b,i.id,$3,$4) order by i.id limit 51`,
      [batchId,q.after??null,r.user.sub,r.user.activeRole]);
    return {...await envelope(c,r),batchId,items:rows.slice(0,50),nextAfter:rows.length>50?rows[49].id:null};
  });
  router.get('/batches/:id/available-period-charges',availableCharges('MANAGED_SERVICE_PERIOD'));
  router.get('/batches/:id/available-service-charges',availableCharges('MANAGED_SERVICE_UNIT'));
  router.get('/batches/:id/available-installments',availableCharges('FIXED_FEE_INSTALLMENT'));
  router.get('/batches/:id/available-retainer-charges',availableCharges('RETAINER_PERIOD'));
  router.get(
    '/batches/:id',
    handle(false, async (c, r) => {
      const query = parse(z.object({ forCancellation: z.literal('true').optional() }).strict(), r.query);
      await authorize(c, r, query.forCancellation ? 'cancel' : 'view');
      const b = await batch(c, r, parse(uuid, r.params.id));
      const result = await detail(c, r, b);
      if (query.forCancellation) result.cancellationToken = (await cancellationObservation(c, r, b.id)).token;
      return result;
    }),
  );
  router.post(
    '/batches/:id/lines',
    handle(true, async (c, r) => {
      const batchId = parse(uuid, r.params.id),
        d = parse(
          z
            .object({ ...bodyBase, itemId: uuid, itemVersion: z.literal(1), expectedLineCount: count })
            .strict(),
          r.body,
        );
      fence(r, d.expectedOwnerKey);
      await authorize(c, r, 'prepare');
      const b = await batch(c, r, batchId, true),
        source = await item(c, r, d.itemId, true, batchId),
        digest = fingerprint(d);
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-line-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      const old = (
        await c.query(
          `select ${lineFields},l.request_fingerprint as fingerprint from invoice_draft_lines l where l.organization_id=$1 and l.legal_entity_id=$2 and l.actor_id=$3 and l.request_id=$4`,
          [...scope(r), r.user.sub, d.requestId],
        )
      ).rows[0];
      if (old) {
        if (old.fingerprint !== digest || old.batchId !== batchId || old.activeRole !== r.user.activeRole)
          throw fail(409, 'INVOICE_DRAFT_KEY', 'Original line request differs.');
        delete old.fingerprint;
        return { ...(await detail(c, r, b)), line: lineView(old), replayed: true };
      }
      const draft = {
          clientId: b.clientId,
          contractId: b.contractId,
          engagementId: b.engagementId,
          currency: b.currency,
          periodStart: b.periodStart,
          periodEnd: b.periodEnd,
          periodBasis: b.periodBasis,
          ownerUserId: b.ownerUserId,
          ownerRole: b.ownerRole,
        },
        match = {
          itemId: source.itemId,
          itemVersion: source.itemVersion,
          clientId: source.clientId,
          contractId: source.contractId,
          engagementId: source.engagementId,
          currency: source.currency,
          workDate: source.workDate,
          eligibleOn: source.eligibleOn,
          amount: source.amount,
          current: source.current,
        };
      let matches;
      if (isContractCharge(source.sourceType)) {
        matches = b.sourceType === source.sourceType && source.current;
      } else if (source.sourceType === 'MILESTONE_ACCEPTANCE') {
        matches = milestoneInvoiceAcquisitionAllowed(draft,source);
      } else {
        matches = invoiceItemMatches(draft,match);
      }
      if (b.state !== 'Draft' || !b.ownerCurrent || !matches)
        throw fail(409, 'INVOICE_DRAFT_SOURCE', 'The whole current item is unavailable for this draft.');
      const occupied = await c.query(
        'select 1 from invoice_draft_occupancies where item_id=$1 and item_version=$2',
        [d.itemId,d.itemVersion],
      );
      if (occupied.rowCount)
        return recordInvoiceOccupancyConflict(c,r,d.requestId,'standard',OCCUPANCY_CONFLICT);
      const lineId = randomUUID();
      const stateAudit = await context(c, r, batchId, lineId, null, d.expectedLineCount);
      const lineArgs = [
        lineId,
        ...scope(r),
        batchId,
        d.expectedLineCount + 1,
        d.itemId,
        d.itemVersion,
        source.eventId,
        source.snapshotId,
        source.currency,
        source.amount,
        JSON.stringify(source.evidence),
        r.user.sub,
        r.user.activeRole,
        d.requestId,
        digest,
        d.reason,
        r.operationId,
      ];
      if (['FIXED_FEE_INSTALLMENT','MILESTONE_ACCEPTANCE','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD'].includes(source.sourceType))
        await c.query(
          "insert into invoice_draft_lines(id,organization_id,legal_entity_id,batch_id,sequence,item_id,item_version,event_id,snapshot_id,currency,amount,billing_evidence,actor_id,active_role,request_id,request_fingerprint,reason,operation_id,source_type)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19)",
          [...lineArgs,source.sourceType],
        );
      else
        await c.query(
          'insert into invoice_draft_lines(id,organization_id,legal_entity_id,batch_id,sequence,item_id,item_version,event_id,snapshot_id,currency,amount,billing_evidence,actor_id,active_role,request_id,request_fingerprint,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18)',
          lineArgs,
        );
      await c.query(
        'insert into invoice_draft_occupancies(item_id,item_version,batch_id,line_id)values($1,$2,$3,$4)',
        [d.itemId, d.itemVersion, batchId, lineId],
      );
      const saved = (await c.query(`select ${lineFields} from invoice_draft_lines l where l.id=$1`, [lineId]))
        .rows[0];
      await audit(c, r, 'Acquire Item', lineId, { batchId, lineId, itemId: saved.itemId }, stateAudit,
        { state: b.state, reservedLineCount: saved.sequence - 1 },
        { state: b.state, reservedLineCount: saved.sequence, sourceType: saved.sourceType,
          eventId: saved.eventId, itemVersion: saved.itemVersion });
      return { ...(await detail(c, r, b)), line: lineView(saved), replayed: false };
    }),
  );
  router.post(
    '/batches/:id/cancellations',
    handle(true, async (c, r) => {
      const batchId = parse(uuid, r.params.id),
        d = parse(
          z
            .object({ ...bodyBase, expectedLineCount: count, expectedCancellationToken: key.optional() })
            .strict(),
          r.body,
        );
      fence(r, d.expectedOwnerKey);
      await authorize(c, r, 'cancel');
      const b = await batch(c, r, batchId, true),
        digest = fingerprint(d);
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `invoice-cancel-request:${scope(r).join(':')}:${r.user.sub}:${d.requestId}`,
      ]);
      const old = (
        await c.query(
          `select ${cancellationFields},c.request_fingerprint as fingerprint from invoice_draft_cancellations c where c.organization_id=$1 and c.legal_entity_id=$2 and c.actor_id=$3 and c.request_id=$4`,
          [...scope(r), r.user.sub, d.requestId],
        )
      ).rows[0];
      if (old) {
        if (old.fingerprint !== digest || old.batchId !== batchId || old.activeRole !== r.user.activeRole)
          throw fail(409, 'INVOICE_DRAFT_KEY', 'Original cancellation differs.');
        delete old.fingerprint;
        return { ...(await detail(c, r, b)), cancellation: old, replayed: true };
      }
      const observed = await cancellationObservation(c, r, batchId);
      // Older clients can cancel only an original, never-submitted draft. Existing receipts replay above.
      if (
        d.expectedCancellationToken
          ? d.expectedCancellationToken !== observed.token
          : observed.state !== 'Draft' || observed.review_id !== null
      ) {
        throw fail(
          409,
          'INVOICE_CANCELLATION_STALE',
          'Invoice review changed. Inspect the batch again before cancelling.',
        );
      }
      const cancellationId = randomUUID();
      if (observed.state === 'Under Review') {
        await cancelInvoiceReview(c,r,batchId,d,digest,o.audit,observed.review_id);
      }
      const stateAudit = await context(c, r, batchId, null, cancellationId, d.expectedLineCount, observed.state);
      const cancelArgs = [
        cancellationId,
        ...scope(r),
        batchId,
        d.expectedLineCount,
        r.user.sub,
        r.user.activeRole,
        d.requestId,
        digest,
        d.reason,
        r.operationId,
      ];
      if (['MILESTONE_ACCEPTANCE','FIXED_FEE_INSTALLMENT','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD'].includes(b.sourceType)) {
        await assertCommercialAuthority(c,r,isContractCharge(b.sourceType)?contractChargeGrant(b.sourceType):'commercial.milestone_billing.view');
        await c.query(
          "insert into invoice_draft_cancellations(id,organization_id,legal_entity_id,batch_id,expected_line_count,actor_id,active_role,request_id,request_fingerprint,reason,operation_id,source_type)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
          [...cancelArgs,b.sourceType],
        );
      } else
        await c.query(
          'insert into invoice_draft_cancellations(id,organization_id,legal_entity_id,batch_id,expected_line_count,actor_id,active_role,request_id,request_fingerprint,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
          cancelArgs,
        );
      await c.query('delete from invoice_draft_occupancies where batch_id=$1', [batchId]);
      const saved = await batch(c, r, batchId);
      await audit(c, r, 'Cancel Draft', cancellationId, { batchId, cancellationId }, stateAudit,
        { state: observed.state, reservedLineCount: d.expectedLineCount, reviewId: observed.review_id },
        { state: saved.state, reservedLineCount: 0, releasedLineCount: d.expectedLineCount, sourceType: saved.sourceType ?? 'TM_SNAPSHOT' });
      return { ...(await detail(c, r, saved)), replayed: false };
    }),
  );
  router.get(
    '/receipts/:type/:requestId',
    handle(false, async (c, r) => {
      parse(z.object({}).strict(), r.query);
      await authorize(c, r);
      const typ = parse(z.enum(['batch', 'line', 'cancellation']), r.params.type),
        requestId = parse(uuid, r.params.requestId);
      if (typ === 'batch') {
        const row = (
          await c.query(
            'select id from invoice_draft_batches where organization_id=$1 and legal_entity_id=$2 and preparer_user_id=$3 and preparer_role=$4 and request_id=$5',
            [...scope(r), r.user.sub, r.user.activeRole, requestId],
          )
        ).rows[0];
        if (!row) throw fail(404, 'INVOICE_DRAFT_UNCONFIRMED', 'Original receipt unavailable.');
        return { ...(await detail(c, r, await batch(c, r, row.id))), type: typ };
      }
      const table = typ === 'line' ? 'invoice_draft_lines' : 'invoice_draft_cancellations',
        fields =
          typ === 'line'
            ? lineFields.replaceAll('l.', 'x.').replaceAll('to_jsonb(l)', 'to_jsonb(x)')
            : cancellationFields.replaceAll('c.', 'x.'),
        row = (
          await c.query(
            `select ${fields} from ${table} x where x.organization_id=$1 and x.legal_entity_id=$2 and x.actor_id=$3 and x.active_role=$4 and x.request_id=$5`,
            [...scope(r), r.user.sub, r.user.activeRole, requestId],
          )
        ).rows[0];
      if (!row) throw fail(404, 'INVOICE_DRAFT_UNCONFIRMED', 'Original receipt unavailable.');
      const d = await detail(c, r, await batch(c, r, row.batchId));
      return typ === 'line'
        ? { ...d, type: typ, line: lineView(row) }
        : { ...d, type: typ, cancellation: row };
    }),
  );
  return router;
};
