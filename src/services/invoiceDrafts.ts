import { milestoneInvoiceEvidence, milestoneEvidenceMatches } from './milestoneInvoiceContracts';
import { z } from 'zod';
import { validInvoiceDraft, invoiceDraftTotal } from '../../shared/invoice-batch-draft.mjs';
import { canonicalHours } from '../../shared/work-hours.mjs';
import { api, ApiClientError } from './apiClient';
import { captureRateContext } from './rateCandidates';
import { billingControlFailures } from './billingControlFailures';
import { invoiceDraftViewKeys, reconciliationViewKeys } from './invoiceWorkspacePermissions';
import { hasRatePermission, isRateContextCurrent, type RateContext } from './rateCandidates';
const uuid = z.string().uuid(),
  id = z.string().trim().min(1).max(200),
  date = z.string().date(),
  reason = z.string().trim().min(3).max(1000),
  instant = z.string().refine((x) => Number.isFinite(Date.parse(x))),
  amount = z.string().regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/),
  definition = z.unknown().refine(validInvoiceDraft);
const refs = z
    .object({
      entityType: z.enum(['Project', 'Engagement', 'Contract']),
      entityId: id,
      lifecycleEventId: id,
      contractVersionId: id,
    })
    .strict(),
  evidence = z
    .object({
      snapshotId: uuid,
      engagementId: id,
      policyId: uuid,
      submissionId: id,
      decisionId: id,
      entryId: uuid,
      billingAdoptionId: uuid,
      projectId: id,
      bindingId: id,
      workDate: date,
      references: z.array(refs).length(3),
      currency: z.string().regex(/^[A-Z]{3}$/),
      amount,
    })
    .strict()
    .refine(
      (x) =>
        /[1-9]/.test(x.amount) &&
        new Set(x.references.map((r) => r.entityType)).size === 3 &&
        x.references.find((r) => r.entityType === 'Project')?.entityId === x.projectId &&
        x.references.find((r) => r.entityType === 'Engagement')?.entityId === x.engagementId &&
        new Set(x.references.map((r) => r.contractVersionId)).size === 1,
    );
const batch = z
  .object({
    id: uuid,
    clientId: id,
    contractId: id,
    engagementId: id,
    currency: z.string().regex(/^[A-Z]{3}$/),
    periodStart: date,
    periodEnd: date,
    periodBasis: z.enum(['WORK_DATE', 'ELIGIBLE_DATE']),
    ownerUserId: uuid,
    ownerRole: id,
    preparerUserId: uuid,
    preparerRole: id,
    requestId: uuid,
    reason,
    createdAt: instant,
    ownerCurrent: z.boolean(),
    sourceType: z.enum(['MILESTONE_ACCEPTANCE','FIXED_FEE_INSTALLMENT','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD']).optional(),
    state: z.enum(['Draft', 'Under Review', 'Approved', 'Exported', 'Billed/Confirmed', 'Cancelled']),
  })
  .strict()
  .refine(
    (x) =>
      x.periodStart <= x.periodEnd &&
      (!x.sourceType ||
        (x.periodBasis === 'ELIGIBLE_DATE' && hasRatePermission(x.sourceType==='MANAGED_SERVICE_PERIOD'?'commercial.service_periods.issue':x.sourceType==='MANAGED_SERVICE_UNIT'?'commercial.service_units.issue':x.sourceType==='RETAINER_PERIOD'?'commercial.retainer_eligibility.issue':x.sourceType==='FIXED_FEE_INSTALLMENT'?'commercial.fixed_fee_eligibility.issue':'commercial.milestone_billing.view'))),
  );
const tmLine = z
  .object({
    id: uuid,
    batchId: uuid,
    sequence: z.number().int().positive(),
    itemId: uuid,
    itemVersion: z.literal(1),
    eventId: uuid,
    snapshotId: uuid,
    currency: z.string().regex(/^[A-Z]{3}$/),
    amount,
    evidence,
    actorId: uuid,
    activeRole: id,
    requestId: uuid,
    reason,
    createdAt: instant,
  })
  .strict()
  .refine(
    (x) =>
      x.snapshotId === x.evidence.snapshotId &&
      x.currency === x.evidence.currency &&
      canonicalHours(x.amount) === canonicalHours(x.evidence.amount),
  );
const milestoneLine = z
  .object({
    id: uuid,
    batchId: uuid,
    sequence: z.number().int().positive(),
    itemId: uuid,
    itemVersion: z.literal(1),
    eventId: uuid,
    snapshotId: z.null(),
    sourceType: z.literal('MILESTONE_ACCEPTANCE'),
    currency: z.string().regex(/^[A-Z]{3}$/),
    amount,
    evidence: milestoneInvoiceEvidence,
    actorId: uuid,
    activeRole: id,
    requestId: uuid,
    reason,
    createdAt: instant,
  })
  .strict();
export const fixedFeeLine = milestoneLine.extend({
  sourceType:z.literal('FIXED_FEE_INSTALLMENT'),
  evidence:z.object({sourceVersion:z.literal(1),contractVersionId:id,installment:z.number().int().min(1).max(120),
    dueOn:date,currency:z.string().regex(/^[A-Z]{3}$/),amount,engagementId:id,contractLifecycleId:id,
    engagementLifecycleId:id,contractAmendmentId:id.nullable(),engagementAmendmentId:id.nullable(),approvalReason:reason}).strict(),
});
export const retainerInvoiceEvidence=z.object({statementId:uuid,statementVersion:z.number().int().positive(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
    reviewId:uuid,contractVersionId:id,engagementId:id,startsOn:date,endsOn:date,periodPrice:z.object({baseFee:amount,overage:amount,total:amount}).strict(),
    contractLifecycleId:id,engagementLifecycleId:id,contractAmendmentId:id.nullable(),engagementAmendmentId:id.nullable(),reason}).strict();
const retainerLine=milestoneLine.extend({
  sourceType:z.literal('RETAINER_PERIOD'),
  evidence:retainerInvoiceEvidence,
});
export const serviceUnitInvoiceEvidence=z.object({evidenceId:uuid,reviewId:uuid,contractVersionId:id,engagementId:id,priceEffectiveFrom:date,serviceDate:date,
    dimensionCode:z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),quantity:z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/),
    unitPrice:z.string().regex(/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/),billingPrecision:z.number().int().min(0).max(4),rounding:z.literal('HALF_UP'),
    contractLifecycleId:id,engagementLifecycleId:id,contractAmendmentId:id.nullable(),engagementAmendmentId:id.nullable(),reason}).strict();
const serviceLine=milestoneLine.extend({sourceType:z.literal('MANAGED_SERVICE_UNIT'),evidence:serviceUnitInvoiceEvidence});
export const servicePeriodInvoiceEvidence=z.object({
  reviewId:uuid,contractVersionId:id,engagementId:id,startsOn:date,endsOn:date,contractLifecycleId:id,contractAmendmentId:id.nullable(),
  engagementLifecycleId:id,engagementAmendmentId:id.nullable(),reason}).strict();
const periodLine=milestoneLine.extend({sourceType:z.literal('MANAGED_SERVICE_PERIOD'),evidence:servicePeriodInvoiceEvidence});
const line = z.union([tmLine, milestoneLine, fixedFeeLine, retainerLine,serviceLine,periodLine]);
const cancellation = z
    .object({
      id: uuid,
      batchId: uuid,
      expectedLineCount: z.number().int().nonnegative(),
      actorId: uuid,
      activeRole: id,
      requestId: uuid,
      reason,
      createdAt: instant,
    })
    .strict(),
  envelope = {
    ownerKey: z.string().regex(/^[a-f0-9]{64}$/),
    actorUserId: uuid,
    activeRole: id,
    organizationId: id,
    legalEntityId: id,
    serverDate: date,
  },
  total = z
    .object({
      lineCount: z.number().int().nonnegative(),
      amount: z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/),
    })
    .strict();
const detail = { ...envelope, batch, lines: z.array(line), total, cancellation: cancellation.nullable() };
const checkDetail = (
  x: z.infer<typeof batch>,
  lines: z.infer<typeof line>[],
  sum: z.infer<typeof total>,
  cancel: z.infer<typeof cancellation> | null,
) => {
  try {
    const computed = invoiceDraftTotal(lines.map((l) => l.amount));
    return (
      new Set(lines.map(l => l.id)).size === lines.length &&
      new Set(lines.map(l => l.itemId)).size === lines.length &&
      new Set(lines.map(l => l.eventId)).size === lines.length &&
      lines.every((l) => ('sourceType' in l ? l.sourceType : undefined) === x.sourceType) &&
      lines.every(
        (l, i) =>
          l.batchId === x.id &&
          l.sequence === i + 1 &&
          l.currency === x.currency &&
          ('sourceType' in l && l.sourceType==='MANAGED_SERVICE_PERIOD' ? l.evidence.engagementId===x.engagementId && l.evidence.startsOn<=l.evidence.endsOn
            : 'sourceType' in l && l.sourceType==='MANAGED_SERVICE_UNIT'
            ? l.evidence.engagementId===x.engagementId && l.evidence.priceEffectiveFrom<=l.evidence.serviceDate
            : 'sourceType' in l && l.sourceType==='RETAINER_PERIOD'
            ? l.evidence.engagementId===x.engagementId && l.evidence.startsOn<=l.evidence.endsOn &&
              canonicalHours(l.evidence.periodPrice.total)===canonicalHours(l.amount)
            : 'sourceType' in l && l.sourceType==='FIXED_FEE_INSTALLMENT'
            ? l.evidence.engagementId===x.engagementId && l.evidence.currency===x.currency &&
              canonicalHours(l.evidence.amount)===canonicalHours(l.amount)
            : 'sourceType' in l ? hasRatePermission('commercial.milestone_billing.view') &&
              x.periodBasis === 'ELIGIBLE_DATE' &&
              milestoneEvidenceMatches(l.evidence, x.engagementId, x.currency, l.amount)
            : l.evidence.engagementId === x.engagementId &&
              l.evidence.references.find((r) => r.entityType === 'Contract')?.entityId === x.contractId),
      ) &&
      computed.lineCount === sum.lineCount &&
      canonicalHours(computed.amount) === canonicalHours(sum.amount) &&
      (x.state === 'Cancelled'
        ? !!cancel && cancel.batchId === x.id && cancel.expectedLineCount === lines.length
        : cancel === null)
    );
  } catch {
    return false;
  }
};
export type InvoiceDraft = z.infer<typeof batch>;
export type InvoiceDraftLine = z.infer<typeof line>;
export type InvoiceDraftDetail = {
  actorUserId: string;
  activeRole: string;
  legalEntityId: string;
  cancellationToken?: string;
  batch: InvoiceDraft;
  lines: InvoiceDraftLine[];
  total: z.infer<typeof total>;
  cancellation: z.infer<typeof cancellation> | null;
};
export type InvoiceDraftOperation =
  | { type: 'batch'; data: { requestId: string; definition: unknown; reason: string } }
  | {
      type: 'line';
      batchId: string;
      data: { requestId: string; itemId: string; itemVersion: 1; expectedLineCount: number; reason: string };
    }
  | {
      type: 'cancellation';
      batchId: string;
      data: {
        requestId: string;
        expectedLineCount: number;
        expectedCancellationToken?: string;
        reason: string;
      };
    };
const operation = z.discriminatedUnion('type', [
  z
    .object({ type: z.literal('batch'), data: z.object({ requestId: uuid, definition, reason }).strict() })
    .strict(),
  z
    .object({
      type: z.literal('line'),
      batchId: uuid,
      data: z
        .object({
          requestId: uuid,
          itemId: uuid,
          itemVersion: z.literal(1),
          expectedLineCount: z.number().int().min(0).max(1000000),
          reason,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('cancellation'),
      batchId: uuid,
      data: z
        .object({
          requestId: uuid,
          expectedLineCount: z.number().int().min(0).max(1000000),
          expectedCancellationToken: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
          reason,
        })
        .strict(),
    })
    .strict(),
]);
const bad = (): never => {
  throw new ApiClientError('Invoice draft response could not be confirmed. Read the original receipt.', {
    status: 503,
  });
};
export function canViewInvoiceWorkspace(section: 'drafts' | 'export' | 'confirmation') {
  const required = section === 'drafts' ? invoiceDraftViewKeys : reconciliationViewKeys;
  return required.every(hasRatePermission) &&
    (section !== 'confirmation' || hasRatePermission('commercial.invoice_batch.confirm'));
}
const current = (c: RateContext | null, mode: 'view' | 'prepare' | 'cancel') => {
  if (!c || !isRateContextCurrent(c) || !canViewInvoiceWorkspace('drafts') ||
      (mode !== 'view' && !hasRatePermission('commercial.invoice_drafts.' + mode)))
    throw new ApiClientError('Current invoice scope or permission changed.', { status: 403 });
  return c;
};
const call = async (
  method: 'GET' | 'POST',
  path: string,
  c: RateContext | null,
  mode: 'view' | 'prepare' | 'cancel',
  body?: object,
) => {
  const ctx = current(c, mode),
    ownerKey = Array.from(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(ctx.ownerIdentity))),
      ),
    )
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('');
  current(ctx, mode);
  const raw = await api.requestWithContext<unknown>(
    method,
    '/api/v1/invoice-drafts' + path,
    body ? { ...body, expectedOwnerKey: ownerKey } : undefined,
    ctx,
  );
  current(ctx, mode);
  const v = z.object(envelope).passthrough().safeParse(raw);
  if (
    !v.success ||
    v.data.ownerKey !== ownerKey ||
    v.data.organizationId !== ctx.scope.organizationId ||
    v.data.legalEntityId !== ctx.scope.legalEntityId ||
    v.data.activeRole !== ctx.activeRole ||
    (uuid.safeParse(ctx.ownerIdentity[1]).success && v.data.actorUserId !== ctx.ownerIdentity[1])
  )
    return bad();
  return v.data;
};
const canonical = (value: unknown) =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
export { captureRateContext };
const balanceAmount = z.string().max(40).regex(/^-?(?:0|[1-9]\d*)(?:\.\d{1,4})?$/);
export const correctionEvidence=z.object({
  adjustmentKind:z.enum(['Discount','Write-off']).optional(),approvedBalanceBefore:z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/).optional(),
  sourceVersion:z.literal(1),reviewId:uuid,policyId:uuid,requestId:uuid,decisionId:uuid,
  originalSourceType:z.enum(['TM_SNAPSHOT','MILESTONE_ACCEPTANCE','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD','FIXED_FEE_INSTALLMENT']),originalEventId:uuid,originalEventVersion:z.literal(1),
  originalItemId:uuid,originalItemVersion:z.literal(1),originalLineId:uuid,originalBatchId:uuid,artifactId:uuid,
  artifactSha256:z.string().regex(/^[a-f0-9]{64}$/),confirmationId:uuid.nullable(),currency:z.string().regex(/^[A-Z]{3}$/),originalAmount:z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/),amount:z.string().regex(/^-(?:0|[1-9]\d*)(?:\.\d{1,4})?$/).refine(v=>/[1-9]/.test(v)),
}).strict();
const reconciliationTotals = {
  controls: z.array(
    z
      .object({
        currency: z.string().regex(/^[A-Z]{3}$/),
        boundary: z.enum([
          'EVENT_BACKED_SOURCE',
          'ELIGIBILITY_EVENT',
          'REGISTER_ITEM',
          'CURRENT_OCCUPANCY',
          'CURRENT_LINE',
          'EXPORTED_LINE',
          'MANUALLY_CONFIRMED_LINE',
          'HISTORICAL_RELEASED_LINE',
        ]),
        lineCount: z.number().int().nonnegative(),
        amount: balanceAmount,
      })
      .strict(),
  ),
  totals: z.array(
    z
      .object({
        currency: z.string().regex(/^[A-Z]{3}$/),
        status: z.enum(['OCCUPIED', 'AVAILABLE', 'SOURCE_UNAVAILABLE']),
        lineCount: z.number().int().nonnegative(),
        amount: balanceAmount,
      })
      .strict(),
  ),
};
const balanceUnits = (value: string) => {
  const [integer, fraction = ''] = value.split('.');
  return BigInt(integer + fraction.padEnd(4, '0'));
};
const balanceFields = {
  currency: z.string().regex(/^[A-Z]{3}$/),
  status: z.enum(['Available', 'Reserved', 'Exported', 'Confirmed']),
  credits: z.number().int().nonnegative(),
  gross: balanceAmount, adjustments: balanceAmount, net: balanceAmount,
};
const count=z.number().int().nonnegative();
function matchesSignedAmounts(row: {gross:string; adjustments:string; net:string; charges:number; credits:number}) {
  if (![row.gross,row.adjustments,row.net].every(value => balanceAmount.safeParse(value).success)) return false;
  const gross = balanceUnits(row.gross), credits = balanceUnits(row.adjustments);
  return row.charges + row.credits > 0 && gross >= 0n && credits <= 0n &&
    (row.charges === 0) === (gross === 0n) && (row.credits === 0) === (credits === 0n) &&
    gross + credits === balanceUnits(row.net);
}
const chargeBalance=z.object({...balanceFields,charges:count}).strict().refine(matchesSignedAmounts);
const fixedFeeBalance=z.object({...balanceFields,installments:count}).strict()
  .transform(({installments,...row})=>({...row,charges:installments})).pipe(chargeBalance);
export type FixedFeeBalance=z.input<typeof fixedFeeBalance>;
const chargeControl = z.object({
  currency:z.string().regex(/^[A-Z]{3}$/),
  boundary:z.enum(['Source','Eligibility event','Register item','Current occupancy','Current line','Batch membership','Exported line','Confirmed line','Released historical line']),
  expected:z.number().int().positive(),observed:z.number().int().nonnegative(),
  amount:balanceAmount,exceptions:z.number().int().nonnegative(),
}).strict().refine(row=>row.observed<=row.expected && row.exceptions<=row.expected && row.expected-row.observed<=row.exceptions);
export const reconciliationGrants={
  'fixed-fee': ['commercial.fixed_fee_reconciliation.view', 'commercial.fixed_fee_eligibility.issue'],
  retainer: ['commercial.retainer_reconciliation.view', 'commercial.retainer_eligibility.issue'],
  'service-units': ['commercial.service_unit_reconciliation.view', 'commercial.service_units.issue'],
  'service-periods': ['commercial.service_period_reconciliation.view', 'commercial.service_periods.issue'],
} as const;
export type ChargeReportSource=keyof typeof reconciliationGrants;
export const canReadChargeReport = (source: ChargeReportSource) =>
  reconciliationGrants[source].some(hasRatePermission);
const ledgerSources=z.enum(['time_and_materials','milestone']);
const chargeSources=z.enum(['fixed-fee','retainer','service-units','service-periods']);
const portfolioSource=z.enum(['all','both',...ledgerSources.options,...chargeSources.options]);
type PortfolioSource=z.infer<typeof portfolioSource>;
const agingCursor = z.string().length(47).refine(value => {
  const [eligibleOn,itemId] = value.split('/');
  return date.safeParse(eligibleOn).success && uuid.safeParse(itemId).success;
});
const agingSignal = z.object({
  itemId: uuid, itemVersion: z.number().int().positive(),
  eventId: uuid, eventVersion: z.number().int().positive(),
  engagementId: id, eligibleOn: date,
  sourceType: z.enum([
    'TM_SNAPSHOT', 'MILESTONE_ACCEPTANCE', 'FIXED_FEE_INSTALLMENT', 'RETAINER_PERIOD',
    'MANAGED_SERVICE_UNIT', 'MANAGED_SERVICE_PERIOD', 'FULL_LINE_REVERSAL', 'CHARGE_ADJUSTMENT',
  ]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  amount: z.string().regex(/^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/),
  ageDays: z.number().int().positive(),
  severity: z.literal('warning'), owner: z.string().min(1),
  reason: z.string().min(1), action: z.string().min(1),
}).strict().refine(row => {
  const credit = row.sourceType === 'FULL_LINE_REVERSAL' || row.sourceType === 'CHARGE_ADJUSTMENT';
  return row.amount.startsWith('-') === credit && /[1-9]/.test(row.amount);
});

const portfolioAging = z.object({
  asOf: date, maxAgeDays: z.number().int().nonnegative(),
  after: agingCursor.nullable(), next: agingCursor.nullable(),
  signals: z.array(agingSignal).max(100),
}).strict().refine(({asOf, maxAgeDays, after, next, signals}) => {
  const seen = new Set<string>();
  let cursor = after;
  for (const row of signals) {
    const key = row.eligibleOn + '/' + row.itemId;
    const days = (Date.parse(asOf) - Date.parse(row.eligibleOn)) / 86_400_000;
    if (days !== row.ageDays || days <= maxAgeDays || seen.has(row.itemId) || (cursor && key <= cursor)) return false;
    seen.add(row.itemId);
    cursor = key;
  }
  return next === null || (signals.length === 100 && next === cursor);
});

export const canReadPortfolioSource=(source:PortfolioSource)=>{
  if (source==='all') return hasRatePermission('commercial.milestone_billing.view') && chargeSources.options.every(canReadChargeReport);
  if (source==='both' || source==='milestone') return hasRatePermission('commercial.milestone_billing.view');
  return source==='time_and_materials' || canReadChargeReport(source);
};
const chargePortfolioTotals={
  controls:z.array(z.object({
    currency:z.string(),boundary:z.string(),lineCount:count,amount:balanceAmount,expected:count,exceptions:count,
  }).strict().refine(({lineCount,...row})=>chargeControl.safeParse({...row,observed:lineCount}).success)),
  totals:z.array(z.object({
    currency:z.string().regex(/^[A-Z]{3}$/),status:z.string().regex(/^(Available|Reserved|Exported|Confirmed) (charges|credits)$/),
    lineCount:z.number().int().positive(),amount:balanceAmount,
  }).strict().refine(row=>row.status.endsWith('credits') ? balanceUnits(row.amount)<0n : balanceUnits(row.amount)>0n)),
};
const combinedChargeControl = z.object({
  ...chargePortfolioTotals.controls.element.shape,
  billingSource: chargeSources,
}).strict().refine(({billingSource, ...control}) => chargePortfolioTotals.controls.element.safeParse(control).success);
const combinedPortfolioTotals = {
  controls: z.array(z.union([
    reconciliationTotals.controls.element.extend({billingSource:ledgerSources}),
    combinedChargeControl,
  ])),
  totals: z.array(z.union([
    reconciliationTotals.totals.element.extend({billingSource:ledgerSources}),
    chargePortfolioTotals.totals.element.safeExtend({billingSource:chargeSources}),
  ])),
};
const portfolioBalance = z.object({
  billingSource: portfolioSource.exclude(['all']),
  currency: balanceFields.currency,
  charges: count,
  credits: count,
  gross: balanceAmount,
  adjustments: balanceAmount,
  net: balanceAmount,
}).strict();

// Check the server's projection against the inspected register states. Never
// derive a missing charge or credit split from occupancy or FX controls.
function matchesPortfolioBalances(
  source: PortfolioSource,
  summary: z.infer<typeof portfolioBalance>[],
  totals: {billingSource?: string; currency: string; lineCount: number; amount: string}[],
) {
  const states = new Map<string, {items: number; net: bigint}>();
  for (const row of totals) {
    const key = (row.billingSource ?? source) + '/' + row.currency;
    const state = states.get(key) ?? {items: 0, net: 0n};
    state.items += row.lineCount;
    state.net += balanceUnits(row.amount);
    states.set(key, state);
  }
  for (const {billingSource, ...row} of summary) {
    const key = billingSource + '/' + row.currency;
    const state = states.get(key);
    if (!state || !matchesSignedAmounts(row) ||
      row.charges + row.credits !== state.items || balanceUnits(row.net) !== state.net) return false;
    states.delete(key);
  }
  return states.size === 0;
}
const portfolioCurrencyFields = {
  fxRateOn: date,
  fxPrecision: z.enum(['0', '1', '2', '3', '4']),
  fxRounding: z.enum(['HALF_UP', 'HALF_EVEN', 'DOWN']),
};
const portfolioCurrencyInput = z.object(portfolioCurrencyFields).strict();
export type PortfolioCurrencyInput = z.infer<typeof portfolioCurrencyInput>;

const currencyCode = z.string().regex(/^[A-Z]{3}$/);
const baseAmount = z.string().max(60).regex(/^-?(?:0|[1-9]\d*)(?:\.\d{1,4})?$/).nullable();
const portfolioBaseCurrency = z.object({
  ...portfolioCurrencyFields,
  target: currencyCode.nullable(),
  profileId: uuid.nullable(),
  available: z.boolean(),
  missingCurrencies: z.array(currencyCode),
  rates: z.array(z.object({
    currency: currencyCode,
    rate: z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,12})?$/).refine(value => /[1-9]/.test(value)),
    rateId: uuid.nullable(),
    revision: z.number().int().positive().nullable(),
    sourceReference: z.string().nullable(),
  }).strict()),
  controls: z.array(baseAmount),
  totals: z.array(baseAmount),
}).strict();

const matchesCurrencySelection = (
  actual?: Partial<PortfolioCurrencyInput>,
  expected?: PortfolioCurrencyInput,
) =>
  actual?.fxRateOn === expected?.fxRateOn &&
  actual?.fxPrecision === expected?.fxPrecision &&
  actual?.fxRounding === expected?.fxRounding;

const chargeReport = async(engagementId:string,c:RateContext|null, includeControls:boolean,source:ChargeReportSource)=>{
    const allowed=()=>canReadChargeReport(source) && hasRatePermission('commercial.invoice_export.view');
    if (!allowed() || !id.safeParse(engagementId).success) return bad();
    const raw=await call('GET','/reconciliation/'+source+'?'+new URLSearchParams(includeControls ? {engagementId,controls:'1'} : {engagementId}),c,'view');
    const report=z.object({...envelope,engagementId:id,balances:z.array(source==='fixed-fee'?fixedFeeBalance:chargeBalance),controls:z.array(chargeControl).optional()}).strict().safeParse(raw);
    if (!allowed() || !report.success || report.data.engagementId!==engagementId) return bad();
    const keys=report.data.balances.map(row=>row.currency+row.status);
    if (new Set(keys).size!==keys.length) return bad();
    const controls=report.data.controls;
    if (includeControls && !controls || controls && new Set(controls.map(row=>row.currency+'/'+row.boundary)).size!==controls.length) return bad();
    return {balances:report.data.balances,controls:controls ?? []};
  };

const fixedFeeReport=async(engagementId:string,c:RateContext|null,includeControls:boolean)=>{
  const report=await chargeReport(engagementId,c,includeControls,'fixed-fee');
  return {...report,balances:report.balances.map(({charges,...row})=>({...row,installments:charges}))};
};
export const invoiceDrafts = {
  fixedFeeBalances: async(engagementId:string,c:RateContext|null) => (await fixedFeeReport(engagementId,c,false)).balances,
  fixedFeeReport: (engagementId:string,c:RateContext|null) => fixedFeeReport(engagementId,c,true),
  chargeReport: (engagementId:string,c:RateContext|null,source:ChargeReportSource) => chargeReport(engagementId,c,true,source),
  availableInstallments: async(batchId:string,c:RateContext|null,after?:string)=>{
    if (!uuid.safeParse(batchId).success || !hasRatePermission('commercial.fixed_fee_eligibility.issue')) return bad();
    const data=await call('GET','/batches/'+batchId+'/available-installments'+(after?'?after='+encodeURIComponent(after):''),c,'view');
    const result=z.object({...envelope,batchId:z.literal(batchId),nextAfter:uuid.nullable(),
      items:z.array(z.object({id:uuid,installment:z.number().int().positive(),dueOn:date,currency:z.string(),amount}).strict()).max(50)
    }).strict().safeParse(data);
    if (!result.success) return bad();
    return result.data;
  },
  availableServiceCharges: async(batchId:string,c:RateContext|null,after?:string)=>{
    if (!uuid.safeParse(batchId).success || !hasRatePermission('commercial.service_units.issue')) return bad();
    const data=await call('GET','/batches/'+batchId+'/available-service-charges'+(after?'?after='+encodeURIComponent(after):''),c,'view');
    const result=z.object({...envelope,batchId:z.literal(batchId),nextAfter:uuid.nullable(),
      items:z.array(z.object({id:uuid,serviceDate:date,dimensionCode:id,currency:z.string().regex(/^[A-Z]{3}$/),amount}).strict()).max(50)
    }).strict().safeParse(data);
    if (!result.success) return bad();
    return result.data;
  },
  availablePeriodCharges: async(batchId:string,c:RateContext|null,after?:string,source:'retainer'|'period'='retainer')=>{
    if (!uuid.safeParse(batchId).success || !hasRatePermission(source==='period'?'commercial.service_periods.issue':'commercial.retainer_eligibility.issue')) return bad();
    const data=await call('GET','/batches/'+batchId+(source==='period'?'/available-period-charges':'/available-retainer-charges')+(after?'?after='+encodeURIComponent(after):''),c,'view');
    const result=z.object({...envelope,batchId:z.literal(batchId),nextAfter:uuid.nullable(),
      items:z.array(z.object({id:uuid,startsOn:date,endsOn:date,currency:z.string(),amount}).strict()).max(50)
    }).strict().safeParse(data);
    if (!result.success) return bad();
    return result.data;
  },
  portfolio: async (
    start: string,
    end: string,
    source: PortfolioSource,
    c: RateContext | null,
    agingAfter?: string,
    fx?: PortfolioCurrencyInput,
  ) => {
    if (agingAfter !== undefined && !agingCursor.safeParse(agingAfter).success) return bad();
    if (fx && !portfolioCurrencyInput.safeParse(fx).success) return bad();
    const allowed = () =>
      hasRatePermission('commercial.invoice_export.view') &&
      canReadPortfolioSource(source) &&
      (!fx || (source === 'all' && hasRatePermission('settings.manage')));
    if (!date.safeParse(start).success || !date.safeParse(end).success || start > end || !allowed())
      return bad();
    const raw = await call(
      'GET',
      '/reconciliation/portfolio?' + new URLSearchParams({start,end,source,forExport:'true',summary:'true',...(agingAfter ? {agingAfter} : {}),...fx}),
      c,
      'view',
    );
    const parsed = z
      .object({
        ...envelope,
        version: z.literal('workos.portfolio-reconciliation/1'),
        reportToken: z.string().regex(/^[a-f0-9]{64}$/),
        start: date,
        end: date,
        source: portfolioSource,
        summary: z.array(portfolioBalance),
        asOf: instant,
        ...(source==='all' ? combinedPortfolioTotals : source in reconciliationGrants ? chargePortfolioTotals : reconciliationTotals),
        baseCurrency: portfolioBaseCurrency.optional(),
        aging: portfolioAging.optional(),
        exceptionCount: z.number().int().nonnegative(),
      })
      .strict()
      .safeParse(raw);
    if (
      !parsed.success ||
      !allowed() ||
      parsed.data.start !== start ||
      parsed.data.end !== end ||
      parsed.data.source !== source ||
      !matchesPortfolioBalances(source, parsed.data.summary, parsed.data.totals) ||
      (parsed.data.aging?.after ?? null) !== (agingAfter ?? null) ||
      !matchesCurrencySelection(parsed.data.baseCurrency, fx)
    )
      return bad();
    if (parsed.data.aging?.signals.some(row => row.eligibleOn < start || row.eligibleOn > end)) return bad();
    const {baseCurrency, controls, totals} = parsed.data;
    if (baseCurrency) {
      const {available, target, profileId, rates, missingCurrencies} = baseCurrency;
      const nativeCurrencies = new Set([...controls, ...totals].map(row => row.currency));
      const covered = [...rates.map(rate => rate.currency), ...missingCurrencies];
      if (
        Boolean(target) !== Boolean(profileId) ||
        available !== Boolean(profileId && missingCurrencies.length === 0) ||
        covered.length !== nativeCurrencies.size ||
        new Set(covered).size !== nativeCurrencies.size ||
        covered.some(currency => !nativeCurrencies.has(currency)) ||
        (!profileId && rates.length > 0) ||
        rates.some(rate => rate.currency === target
          ? rate.rate !== '1' || rate.rateId !== null || rate.revision !== null || rate.sourceReference !== null
          : rate.rateId === null || rate.revision === null || rate.sourceReference === null) ||
        baseCurrency.controls.length !== controls.length ||
        baseCurrency.totals.length !== totals.length ||
        [...baseCurrency.controls, ...baseCurrency.totals].some(value =>
          available !== (value !== null) ||
          (value !== null && (value.split('.')[1]?.length ?? 0) !== Number(baseCurrency.fxPrecision)))
      ) return bad();
    }
    return parsed.data;
  },

  reconciliation: async (engagementId: string, c: RateContext | null) => {
    if (!id.safeParse(engagementId).success || !hasRatePermission('commercial.invoice_export.view'))
      return bad();
    const raw = await call('GET', '/reconciliation?' + new URLSearchParams({ engagementId }), c, 'view');
    if (!hasRatePermission('commercial.invoice_export.view')) return bad();
    const commonRow = z
      .object({
        itemId: uuid,
        itemVersion: z.literal(1),
        eventId: uuid,
        eventVersion: z.literal(1),
        eligibilityApprovalId: uuid,
        eligibilityDecisionId: uuid,
        clientId: id,
        contractId: id,
        engagementId: id,
        eligibleOn: date,
        currency: z.string().regex(/^[A-Z]{3}$/),
        amount: balanceAmount,
        sourceAmount: balanceAmount.nullable(),
        sourceCurrency: z.string().regex(/^[A-Z]{3}$/).nullable(),
        sourceMatches: z.boolean(),
        sourceCurrent: z.boolean(),
        batchId: uuid.nullable(),
        lineId: uuid.nullable(),
        acquisitionRequestId: uuid.nullable(),
        acquisitionOperationId: id.nullable(),
        lineAmount: balanceAmount.nullable(),
        lineCurrency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .nullable(),
        batchState: z
          .enum(['Draft', 'Under Review', 'Approved', 'Exported', 'Billed/Confirmed', 'Cancelled'])
          .nullable(),
        artifactId: uuid.nullable(),
        artifactHash: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
        confirmationId: uuid.nullable(),
        lineMatches: z.boolean(),
        artifactMatches: z.boolean(),
        historicalLineCount: z.number().int().nonnegative(),
        history: z.array(
          z
            .object({
              lineId: uuid,
              batchId: uuid,
              batchState: z.enum([
                'Draft',
                'Under Review',
                'Approved',
                'Exported',
                'Billed/Confirmed',
                'Cancelled',
              ]),
              amount: balanceAmount,
              currency: z.string().regex(/^[A-Z]{3}$/),
              matches: z.boolean(),
            })
            .strict(),
        ),
        status: z.enum(['OCCUPIED', 'AVAILABLE', 'SOURCE_UNAVAILABLE']),
        controlOk: z.boolean(),
      })
      .strict();
    const row = z.union([
      commonRow.extend({ sourceType: z.literal('TM_SNAPSHOT'), snapshotId: uuid, evidence }),
      commonRow.extend({
        sourceType: z.literal('MILESTONE_ACCEPTANCE'),
        snapshotId: z.null(),
        milestoneId: id,
        evidence: milestoneInvoiceEvidence,
        acceptanceMatches: z.boolean(),
      }),
      commonRow.extend({
        sourceType: z.enum(['FULL_LINE_REVERSAL','CHARGE_ADJUSTMENT']),
        snapshotId: uuid.nullable(),
        milestoneId: id.optional(),
        acceptanceMatches: z.boolean().optional(),
        evidence: correctionEvidence,
      }),
    ]);
    const report = z
      .object({
        ...envelope,
        asOf: instant,
        engagementId: id,
        version: z.enum(['workos.tm-reconciliation/1', 'workos.milestone-reconciliation/1']),
        reportToken: z.string().regex(/^[a-f0-9]{64}$/),
        items: z.array(row).max(500),
        missingEvents: z
          .array(
            z
              .object({
                eventId: uuid,
                snapshotId: uuid.nullable(),
                milestoneId: id.optional(),
                currency: z.string().regex(/^[A-Z]{3}$/),
                amount: balanceAmount,
                sourceAmount: balanceAmount.nullable(),
                sourceCurrency: z.string().regex(/^[A-Z]{3}$/).nullable(),
              })
              .strict(),
          )
          .max(500),
        ...reconciliationTotals,
        exceptionCount: z.number().int().nonnegative(),
      })
      .strict()
      .safeParse(raw);
    if (!report.success || report.data.engagementId !== engagementId) return bad();
    const value = report.data,
      keys = new Set<string>();
    const milestone = value.version === 'workos.milestone-reconciliation/1';
    if (
      (milestone && !hasRatePermission('commercial.milestone_billing.view')) ||
      value.missingEvents.some((e) =>
        milestone ? !e.milestoneId || e.snapshotId !== null : !e.snapshotId || e.milestoneId !== undefined,
      ) ||
      value.exceptionCount !== value.items.filter((x) => !x.controlOk).length + value.missingEvents.length ||
      value.items.some(
        (x) =>
          x.historicalLineCount !== x.history.length ||
          x.engagementId !== engagementId ||
          x.sourceMatches !==
            (x.sourceAmount !== null && x.sourceCurrency === x.currency &&
              balanceUnits(x.sourceAmount) === balanceUnits(x.amount)) ||
          milestone !== ('milestoneId' in x && !!x.milestoneId) ||
          (x.sourceType === 'MILESTONE_ACCEPTANCE'
            ? x.milestoneId !== x.evidence.milestoneId ||
              x.engagementId !== x.evidence.engagementId ||
              x.eligibilityDecisionId !== x.evidence.decisionId
            : x.sourceType === 'TM_SNAPSHOT' ? x.snapshotId !== x.evidence.snapshotId
            : x.evidence.reviewId !== x.eligibilityApprovalId || x.evidence.decisionId !== x.eligibilityDecisionId ||
              x.evidence.originalSourceType !== (milestone ? 'MILESTONE_ACCEPTANCE' : 'TM_SNAPSHOT') ||
              (x.snapshotId === null) !== milestone ||
              (x.sourceType === 'CHARGE_ADJUSTMENT') !== Boolean(x.evidence.adjustmentKind)) ||
          x.currency !== x.evidence.currency ||
          balanceUnits(x.amount) !== balanceUnits(x.evidence.amount) ||
          x.status !== (x.batchId ? 'OCCUPIED' : x.sourceCurrent ? 'AVAILABLE' : 'SOURCE_UNAVAILABLE') ||
          Boolean(x.batchId) !== Boolean(x.lineId) ||
          Boolean(x.batchId) !== Boolean(x.acquisitionRequestId) ||
          Boolean(x.batchId) !== Boolean(x.acquisitionOperationId) ||
          x.controlOk !== (billingControlFailures(x, milestone).length === 0),
      )
    )
      return bad();
    for (const t of value.totals) {
      const k = t.currency + ':' + t.status;
      if (keys.has(k)) return bad();
      keys.add(k);
      const selected = value.items.filter((x) => x.currency === t.currency && x.status === t.status),
        sum = selected.reduce((n, x) => n + balanceUnits(x.amount), 0n);
      if (
        !selected.length ||
        selected.length !== t.lineCount ||
        sum !== balanceUnits(t.amount)
      )
        return bad();
    }
    if (value.items.some((x) => !keys.has(x.currency + ':' + x.status))) return bad();
    const grouped = new Map<string, string[]>(),
      add = (currency: string | null, boundary: string, v: string | null) => {
        if (currency === null || v === null) return;
        const k = currency + ':' + boundary;
        grouped.set(k, [...(grouped.get(k) ?? []), v]);
      };
    for (const x of value.items) {
      add(x.sourceCurrency, 'EVENT_BACKED_SOURCE', x.sourceAmount);
      add(x.currency, 'ELIGIBILITY_EVENT', x.amount);
      add(x.currency, 'REGISTER_ITEM', x.amount);
      if (x.batchId) {
        add(x.currency, 'CURRENT_OCCUPANCY', x.amount);
        if (x.lineCurrency && x.lineAmount) {
          add(x.lineCurrency, 'CURRENT_LINE', x.lineAmount);
          if (['Exported', 'Billed/Confirmed'].includes(x.batchState ?? ''))
            add(x.lineCurrency, 'EXPORTED_LINE', x.lineAmount);
          if (x.batchState === 'Billed/Confirmed')
            add(x.lineCurrency, 'MANUALLY_CONFIRMED_LINE', x.lineAmount);
        }
      }
      for (const h of x.history)
        if (h.batchState === 'Cancelled') add(h.currency, 'HISTORICAL_RELEASED_LINE', h.amount);
    }
    for (const x of value.missingEvents) {
      add(x.sourceCurrency, 'EVENT_BACKED_SOURCE', x.sourceAmount);
      add(x.currency, 'ELIGIBILITY_EVENT', x.amount);
    }
    const seen = new Set<string>();
    for (const t of value.controls) {
      const k = t.currency + ':' + t.boundary,
        amounts = grouped.get(k);
      if (!amounts || seen.has(k)) return bad();
      seen.add(k);
      const total = amounts.reduce((n, x) => n + balanceUnits(x), 0n);
      if (amounts.length !== t.lineCount || total !== balanceUnits(t.amount))
        return bad();
    }
    if (seen.size !== grouped.size) return bad();
    return value;
  },
  exportReconciliation: async (
    report:
      | { engagementId: string; reportToken: string; version?: string }
      | {
          start: string;
          end: string;
          source: PortfolioSource;
          aging?: {after?: string | null};
          baseCurrency?: PortfolioCurrencyInput;
          reportToken: string;
          version: 'workos.portfolio-reconciliation/1';
        },
    requestId: string,
    why: string,
    c: RateContext | null,
  ) => {
    if (
      !uuid.safeParse(requestId).success ||
      !reason.safeParse(why).success ||
      !hasRatePermission('commercial.invoice_export.view') ||
      !hasRatePermission('reports.export')
    )
      return bad();
    const portfolio = 'source' in report;
    const fx = portfolio && report.baseCurrency
      ? {fxRateOn: report.baseCurrency.fxRateOn, fxPrecision: report.baseCurrency.fxPrecision,
          fxRounding: report.baseCurrency.fxRounding}
      : undefined;
    if (fx && !portfolioCurrencyInput.safeParse(fx).success) return bad();
    const filters = portfolio
      ? { start: report.start, end: report.end, source: report.source,
          ...(report.aging?.after ? {agingAfter:report.aging.after} : {}), ...fx }
      : { engagementId: report.engagementId };
    const allowedSource=()=>portfolio ? canReadPortfolioSource(report.source) &&
      (!fx || (report.source === 'all' && hasRatePermission('settings.manage')))
      : report.version!=='workos.milestone-reconciliation/1' || hasRatePermission('commercial.milestone_billing.view');
    if (!allowedSource()) return bad();
    const amountEncoding = 'signed-decimal-v1';
    const raw = await call(
      'POST',
      portfolio ? '/reconciliation/portfolio/exports' : '/reconciliation/exports',
      c,
      'view',
      { ...filters, amountEncoding, expectedReportToken: report.reportToken, requestId, reason: why },
    );
    if (
      !hasRatePermission('commercial.invoice_export.view') ||
      !hasRatePermission('reports.export') ||
      !allowedSource()
    )
      return bad();
    const receipt = {
      ...envelope,
      amountEncoding: z.literal(amountEncoding),
      requestId: uuid,
      asOf: instant,
      reportToken: z.string().regex(/^[a-f0-9]{64}$/),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      bytes: z.number().int().nonnegative(),
      csv: z.string(),
    };
    const out = z
      .discriminatedUnion('version', [
        z
          .object({
            ...receipt,
            engagementId: id,
            version: z.enum(['workos.tm-reconciliation/1', 'workos.milestone-reconciliation/1']),
          })
          .strict(),
        z
          .object({
            ...receipt,
            start: date,
            end: date,
            source: portfolioSource,
            agingAfter: agingCursor.optional(),
            fxRateOn: portfolioCurrencyFields.fxRateOn.optional(),
            fxPrecision: portfolioCurrencyFields.fxPrecision.optional(),
            fxRounding: portfolioCurrencyFields.fxRounding.optional(),
            version: z.literal('workos.portfolio-reconciliation/1'),
          })
          .strict(),
      ])
      .safeParse(raw);
    if (
      !out.success ||
      out.data.requestId !== requestId ||
      out.data.reportToken !== report.reportToken ||
      out.data.version !== (report.version ?? 'workos.tm-reconciliation/1')
    )
      return bad();
    if ('source' in out.data) {
      if (
        !portfolio ||
        out.data.start !== report.start ||
        out.data.end !== report.end ||
        out.data.source !== report.source ||
        (out.data.agingAfter ?? null) !== (report.aging?.after ?? null) ||
        !matchesCurrencySelection(out.data, fx)
      )
        return bad();
    } else if (portfolio || out.data.engagementId !== report.engagementId) return bad();
    const data = new TextEncoder().encode(out.data.csv),
      hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('');
    if (data.length !== out.data.bytes || hash !== out.data.sha256 || !c || !isRateContextCurrent(c))
      return bad();
    return out.data;
  },
  owners: async (c: RateContext, engagementId: string, period: boolean, search: string, after?: string) => {
    const query = new URLSearchParams({engagementId, period: String(period), search});
    if (after) query.set('after', after);
    const raw = await call('GET', '/owner-choices?' + query, c, 'prepare');
    const page = z.object({
      ...envelope, engagementId: z.literal(engagementId), period: z.literal(period), search: z.literal(search),
      users: z.array(z.object({id: uuid, name: id, code: id, roles: z.array(id).min(1)}).strict()).max(25),
      nextAfter: uuid.nullable(),
    }).strict().safeParse(raw);
    if (!page.success) return bad();
    const {users, nextAfter} = page.data;
    if (users.some((user, i) => user.id <= (i ? users[i - 1].id : after ?? '') ||
        new Set(user.roles).size !== user.roles.length) ||
        (nextAfter && (users.length !== 25 || users.at(-1)?.id !== nextAfter))) return bad();
    return {users, nextAfter};
  },
  list: async (c: RateContext | null, after?: string) => {
    if (after && !uuid.safeParse(after).success) return bad();
    const raw = await call(
        'GET',
        '/batches' + (after ? '?' + new URLSearchParams({ after }) : ''),
        c,
        'view',
      ),
      out = z
        .object({ ...envelope, batches: z.array(batch).max(50), nextAfter: uuid.nullable() })
        .strict()
        .safeParse(raw);
    if (!out.success) return bad();
    return out.data;
  },
  inspect: async (batchId: string, c: RateContext | null, forCancellation = false) => {
    if (!uuid.safeParse(batchId).success) return bad();
    const raw = await call(
        'GET',
        '/batches/' + batchId + (forCancellation ? '?forCancellation=true' : ''),
        c,
        forCancellation ? 'cancel' : 'view',
      ),
      out = z
        .object({
          ...detail,
          cancellationToken: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
        })
        .strict()
        .safeParse(raw);
    if (
      !out.success ||
      (forCancellation && !out.data.cancellationToken) ||
      out.data.batch.id !== batchId ||
      !checkDetail(out.data.batch, out.data.lines, out.data.total, out.data.cancellation)
    )
      return bad();
    return out.data;
  },
  run: async (op: InvoiceDraftOperation, c: RateContext | null, receipt = false) => {
    if (!operation.safeParse(op).success) return bad();
    // Older receipts remain readable. New cancellations always pin the inspected review state.
    if (op.type === 'cancellation' && !receipt && !op.data.expectedCancellationToken) return bad();
    const mode = receipt ? 'view' : op.type === 'cancellation' ? 'cancel' : 'prepare',
      path = receipt
        ? '/receipts/' + op.type + '/' + op.data.requestId
        : op.type === 'batch'
          ? '/batches'
          : '/batches/' + op.batchId + '/' + (op.type === 'line' ? 'lines' : 'cancellations'),
      raw = await call(receipt ? 'GET' : 'POST', path, c, mode, receipt ? undefined : op.data),
      out = z
        .object({
          ...detail,
          ...(receipt ? { type: z.literal(op.type) } : { replayed: z.boolean() }),
          ...(op.type === 'line' ? { line } : {}),
        })
        .strict()
        .safeParse(raw);
    if (!out.success || !checkDetail(out.data.batch, out.data.lines, out.data.total, out.data.cancellation))
      return bad();
    const result = out.data;
    if (op.type === 'batch') {
      const b = result.batch,
        def = op.data.definition as Record<string, unknown>,
        observed = {
          clientId: b.clientId,
          contractId: b.contractId,
          engagementId: b.engagementId,
          currency: b.currency,
          periodStart: b.periodStart,
          periodEnd: b.periodEnd,
          ...(def.sourceType!==undefined?{sourceType:b.sourceType}:{}),
          periodBasis: b.periodBasis,
          ownerUserId: b.ownerUserId,
          ownerRole: b.ownerRole,
        };
      if (
        canonical(observed) !== canonical(def) ||
        b.requestId !== op.data.requestId ||
        b.reason !== op.data.reason ||
        b.preparerUserId !== result.actorUserId ||
        b.preparerRole !== result.activeRole
      )
        return bad();
    } else if (op.type === 'line') {
      if (result.batch.id !== op.batchId || !('line' in result)) return bad();
      const l = result.line;
      if (
        l.batchId !== op.batchId ||
        l.itemId !== op.data.itemId ||
        l.itemVersion !== op.data.itemVersion ||
        l.sequence !== op.data.expectedLineCount + 1 ||
        l.requestId !== op.data.requestId ||
        l.reason !== op.data.reason ||
        l.actorId !== result.actorUserId ||
        l.activeRole !== result.activeRole ||
        !result.lines.some((x) => x.id === l.id)
      )
        return bad();
    } else {
      const q = result.cancellation;
      if (
        result.batch.id !== op.batchId ||
        !q ||
        q.batchId !== op.batchId ||
        q.requestId !== op.data.requestId ||
        q.expectedLineCount !== op.data.expectedLineCount ||
        q.reason !== op.data.reason ||
        q.actorId !== result.actorUserId ||
        q.activeRole !== result.activeRole
      )
        return bad();
    }
    return result;
  },
};
