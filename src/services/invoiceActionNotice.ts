import * as z from 'zod';
import { INVOICE_ACTION_TRIGGERS, validInvoiceActionTemplate } from '../../shared/invoice-action-required.mjs';
import { api, ApiClientError } from './apiClient';
import { captureRateContext } from './rateCandidates';
import { hasRatePermission, isRateContextCurrent, type RateContext } from './rateCandidates';
const uuid = z.string().uuid(),
  id = z.string().trim().min(1).max(200),
  hash = z.string().regex(/^[a-f0-9]{64}$/),
  reason = z.string().trim().min(3).max(1000),
  date = z.string().date(),
  instant = z.string().refine((x) => Number.isFinite(Date.parse(x))),
  definition = z.unknown().refine(validInvoiceActionTemplate);
const env = {
  ownerKey: hash,
  actorUserId: uuid,
  activeRole: id,
  organizationId: id,
  legalEntityId: id,
  serverDate: date,
};
const triggerKind = z.enum(INVOICE_ACTION_TRIGGERS);
const matchesAssessmentCount = (kind: z.infer<typeof triggerKind>, count: number) =>
  kind === 'EMPTY_DRAFT_ASSESSMENT' ? count === 0 : count > 0;
const template = z
  .object({
    id: uuid,
    engagementId: id,
    sequence: z.number().int().positive(),
    previousId: uuid.nullable(),
    effectiveFrom: date,
    definition,
    actorId: uuid,
    activeRole: id,
    requestId: uuid,
    reason,
    createdAt: instant,
  })
  .strict()
  .refine((x) => (x.sequence === 1 ? x.previousId === null : x.previousId !== null));
const source = z
  .object({
    batchId: uuid,
    engagementId: id,
    state: z.enum(['Draft', 'Under Review', 'Approved', 'Exported', 'Billed/Confirmed', 'Cancelled']),
    ownerCurrent: z.boolean(),
    lineCount: z.number().int().nonnegative(),
    lineageHash: hash.nullable(),
    triggerKind: triggerKind.nullable(),
    templateId: uuid.nullable(),
    ownerUserId: uuid,
    preparerUserId: uuid,
  })
  .strict()
  .refine((x) => !x.triggerKind || (
    x.state === 'Draft' && x.lineageHash !== null && matchesAssessmentCount(x.triggerKind, x.lineCount)
  ));
const event = z
  .object({
    id: uuid,
    batchId: uuid,
    templateId: uuid,
    eventKey: z.literal('invoice_batch.action_required'),
    policyClass: z.literal('ACTION_REQUIRED'),
    triggerKind,
    lineageHash: hash,
    lineCount: z.number().int().nonnegative(),
    actorId: uuid,
    activeRole: id,
    requestId: uuid,
    reason,
    createdAt: instant,
  })
  .strict()
  .refine((x) => matchesAssessmentCount(x.triggerKind, x.lineCount));
export type InvoiceActionTrigger = z.infer<typeof triggerKind>;
export type InvoiceActionSource = z.infer<typeof source>;
export type InvoiceActionTemplate = z.infer<typeof template>;
export type InvoiceActionOperation =
  | {
      type: 'template';
      data: {
        requestId: string;
        expectedLatestId: string | null;
        effectiveFrom: string;
        definition: unknown;
        reason: string;
      };
    }
  | {
      type: 'assessment';
      data: {
        requestId: string; batchId: string; templateId: string; lineageHash: string;
        expectedTrigger?: InvoiceActionTrigger; reason: string;
      };
    };
const operation = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('template'),
      data: z
        .object({
          requestId: uuid,
          expectedLatestId: uuid.nullable(),
          effectiveFrom: date,
          definition,
          reason,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('assessment'),
      data: z
        .object({ requestId: uuid, batchId: uuid, templateId: uuid, lineageHash: hash, expectedTrigger: triggerKind.optional(), reason })
        .strict(),
    })
    .strict(),
]);
const bad = (): never => {
  throw new ApiClientError('Invoice action notice could not be confirmed. Read the original receipt.', {
    status: 503,
  });
};
const current = (c: RateContext | null, mode: 'view' | 'manager' | 'prepare') => {
  const keys = [
    'commercial.contracts.view',
    'commercial.tm_billing.view',
    'commercial.invoice_drafts.view',
    'employees.view',
    'notifications.view',
    ...(mode === 'manager'
      ? ['commercial.contracts.manage', 'commercial.invoice_approval.manage']
      : mode === 'prepare'
        ? ['commercial.invoice_drafts.prepare']
        : []),
  ];
  if (!c || !isRateContextCurrent(c) || !keys.every(hasRatePermission))
    throw new ApiClientError('Current invoice scope or permission changed.', { status: 403 });
  return c;
};
const call = async (
  method: 'GET' | 'POST',
  path: string,
  c: RateContext | null,
  mode: 'view' | 'manager' | 'prepare',
  body?: object,
) => {
  const ctx = current(c, mode),
    key = Array.from(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(ctx.ownerIdentity))),
      ),
    )
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('');
  current(ctx, mode);
  const raw = await api.requestWithContext<unknown>(
    method,
    '/api/v1/invoice-action-notices' + path,
    body ? { ...body, expectedOwnerKey: key } : undefined,
    ctx,
  );
  current(ctx, mode);
  const v = z.object(env).passthrough().safeParse(raw);
  if (
    !v.success ||
    v.data.ownerKey !== key ||
    v.data.organizationId !== ctx.scope.organizationId ||
    v.data.legalEntityId !== ctx.scope.legalEntityId ||
    v.data.activeRole !== ctx.activeRole ||
    (uuid.safeParse(ctx.ownerIdentity[1]).success && v.data.actorUserId !== ctx.ownerIdentity[1])
  )
    return bad();
  return v.data;
};
const canonical = (v: unknown) =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );
export { captureRateContext };
export const invoiceActionNotice = {
  templates: async (engagementId: string, c: RateContext | null) => {
    if (!id.safeParse(engagementId).success) return bad();
    const x = z
      .object({ ...env, templates: z.array(template).max(20) })
      .strict()
      .safeParse(await call('GET', '/templates?' + new URLSearchParams({ engagementId }), c, 'manager'));
    if (!x.success || x.data.templates.some((t) => t.engagementId !== engagementId)) return bad();
    return x.data.templates;
  },
  sources: async (engagementId: string, c: RateContext | null, after?: string) => {
    if (!id.safeParse(engagementId).success || (after && !uuid.safeParse(after).success)) return bad();
    const query = new URLSearchParams({ engagementId });
    if (after) query.set('after', after);
    const x = z
      .object({ ...env, batchIds: z.array(uuid).max(20), nextAfter: uuid.nullable() })
      .strict()
      .safeParse(await call('GET', '/sources?' + query, c, 'prepare'));
    if (!x.success ||
      x.data.batchIds.some((batchId, index, ids) => batchId <= (ids[index - 1] ?? after ?? '')) ||
      (x.data.nextAfter !== null && (x.data.batchIds.length !== 20 || x.data.nextAfter !== x.data.batchIds.at(-1)))
    ) return bad();
    return x.data;
  },
  source: async (batchId: string, c: RateContext | null) => {
    if (!uuid.safeParse(batchId).success) return bad();
    const x = z
      .object({ ...env, source })
      .strict()
      .safeParse(await call('GET', '/sources/' + batchId, c, 'prepare'));
    if (!x.success || x.data.source.batchId !== batchId) return bad();
    return x.data.source;
  },
  run: async (op: InvoiceActionOperation, engagementId: string, c: RateContext | null, receipt = false) => {
    if (
      !operation.safeParse(op).success ||
      !id.safeParse(engagementId).success ||
      (op.type === 'template' &&
        (op.data.definition as { engagementId: string }).engagementId !== engagementId)
    )
      return bad();
    const mode = op.type === 'template' ? 'manager' : receipt ? 'view' : 'prepare',
      path = receipt
        ? (op.type === 'template' ? '/template-receipts/' : '/receipts/') + op.data.requestId
        : op.type === 'template'
          ? '/templates'
          : '/assessments',
      raw = await call(receipt ? 'GET' : 'POST', path, c, mode, receipt ? undefined : op.data);
    if (op.type === 'template') {
      const x = z
        .object({ ...env, ...(receipt ? {} : { replayed: z.boolean() }), template })
        .strict()
        .safeParse(raw);
      if (
        !x.success ||
        x.data.template.requestId !== op.data.requestId ||
        x.data.template.actorId !== x.data.actorUserId ||
        x.data.template.activeRole !== x.data.activeRole ||
        x.data.template.engagementId !== engagementId ||
        x.data.template.previousId !== op.data.expectedLatestId ||
        x.data.template.effectiveFrom !== op.data.effectiveFrom ||
        x.data.template.reason !== op.data.reason ||
        canonical(x.data.template.definition) !== canonical(op.data.definition)
      )
        return bad();
      return x.data.template;
    }
    const x = z
      .object({ ...env, ...(receipt ? {} : { replayed: z.boolean() }), event })
      .strict()
      .safeParse(raw);
    if (
      !x.success ||
      x.data.event.requestId !== op.data.requestId ||
      x.data.event.actorId !== x.data.actorUserId ||
      x.data.event.activeRole !== x.data.activeRole ||
      x.data.event.batchId !== op.data.batchId ||
      x.data.event.templateId !== op.data.templateId ||
      x.data.event.lineageHash !== op.data.lineageHash ||
      x.data.event.triggerKind !== (op.data.expectedTrigger ?? 'EMPTY_DRAFT_ASSESSMENT') ||
      x.data.event.reason !== op.data.reason
    )
      return bad();
    return x.data.event;
  },
};
