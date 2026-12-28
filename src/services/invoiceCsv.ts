import { CREDIT_CSV_SCHEMA,verifyCreditCsv,renderCreditCsv } from '../../shared/correction-invoice-csv.mjs';
import { verifyMilestoneInvoiceCsv,verifyRetainerInvoiceCsv,verifyServiceInvoiceCsv,verifyPeriodInvoiceCsv,verifyFixedFeeInvoiceCsv } from './milestoneInvoiceCsv';
import { validInvoiceConfirmationCommand, validConfirmationTotal } from '../../shared/invoice-billing-confirmation.mjs';
import { z } from 'zod';
import { createInvoiceLineageCheck, invoiceDraftTotal } from '../../shared/invoice-batch-draft.mjs';
import { canonicalHours, compareHours } from '../../shared/work-hours.mjs';
import { api, ApiClientError } from './apiClient';
import { captureRateContext } from './rateCandidates';
import { hasRatePermission, isRateContextCurrent, type RateContext } from './rateCandidates';
const uuid = z.string().uuid(),
  id = z.string().trim().min(1).max(200),
  date = z.string().date(),
  reason = z.string().trim().min(3).max(1000),
  hash = z.string().regex(/^[a-f0-9]{64}$/),
  money = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/),
  instant = z.string().refine((x) => Number.isFinite(Date.parse(x))),
  schema = z.enum(['workos.invoice-tm-csv/1', 'workos.invoice-milestone-csv/1','workos.invoice-retainer-csv/1','workos.invoice-service-unit-csv/1','workos.invoice-service-period-csv/1','workos.invoice-fixed-fee-csv/2','workos.invoice-credit-csv/1']),
  envelope = {
    ownerKey: hash,
    actorUserId: uuid,
    activeRole: id,
    organizationId: id,
    legalEntityId: id,
    serverDate: date,
  };
const creditAmount = z.string().regex(/^-(?:0|[1-9]\d*)(?:\.\d{1,4})?$/).refine(v => /[1-9]/.test(v));
const reference = z
    .object({
      entityType: z.enum(['Project', 'Engagement', 'Contract']),
      entityId: id,
      lifecycleEventId: id,
      contractVersionId: id,
    })
    .strict(),
  billingEvidence = z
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
      references: z.array(reference).length(3),
      currency: z.string().regex(/^[A-Z]{3}$/),
      amount: money,
    })
    .strict();
const tmLine = z
    .object({
      lineId: uuid,
      sequence: z.number().int().positive(),
      itemId: uuid,
      itemVersion: z.literal(1),
      eventId: uuid,
      snapshotId: uuid,
      workDate: date,
      eligibleDate: date,
      currency: z.string().regex(/^[A-Z]{3}$/),
      amount: money,
    })
    .strict(),
  control = z
    .object({
      lineCount: z.number().int().positive(),
      total: money,
      currency: z.string().regex(/^[A-Z]{3}$/),
    })
    .strict();
const milestoneLine = z
  .object({
    lineId: uuid,
    sequence: z.number().int().positive(),
    itemId: uuid,
    itemVersion: z.literal(1),
    eventId: uuid,
    sourceType: z.literal('MILESTONE_ACCEPTANCE'),
    milestoneId: id,
    eligibleDate: date,
    currency: z.string().regex(/^[A-Z]{3}$/),
    amount: money,
  })
  .strict();
const retainerLine=milestoneLine.omit({milestoneId:true}).extend({sourceType:z.literal('RETAINER_PERIOD'),statementId:uuid,reviewId:uuid});
const serviceLine=milestoneLine.omit({milestoneId:true}).extend({sourceType:z.literal('MANAGED_SERVICE_UNIT'),evidenceId:uuid,reviewId:uuid});
const periodLine=milestoneLine.omit({milestoneId:true}).extend({sourceType:z.literal('MANAGED_SERVICE_PERIOD'),reviewId:uuid});
const installmentLine=milestoneLine.omit({milestoneId:true}).extend({sourceType:z.literal('FIXED_FEE_INSTALLMENT'),installment:z.number().int().min(1).max(120),dueOn:date});
const line = z.union([tmLine, milestoneLine,retainerLine,serviceLine,periodLine,installmentLine]);
const sourceGrant=(sourceType:string)=>sourceType==='FIXED_FEE_INSTALLMENT'?'commercial.fixed_fee_eligibility.issue':sourceType==='MANAGED_SERVICE_PERIOD'?'commercial.service_periods.issue':sourceType==='MANAGED_SERVICE_UNIT'?'commercial.service_units.issue':sourceType==='RETAINER_PERIOD'?'commercial.retainer_eligibility.issue':'commercial.milestone_billing.view';
const sourceBase = z
  .object({
    id: uuid,
    sourceType: z.enum(['MILESTONE_ACCEPTANCE','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD','FIXED_FEE_INSTALLMENT']).optional(),
    state: z.enum(['Draft', 'Under Review', 'Approved', 'Exported', 'Billed/Confirmed', 'Cancelled']),
    clientId: id,
    contractId: id,
    engagementId: id,
    currency: z.string().regex(/^[A-Z]{3}$/),
    periodStart: date,
    periodEnd: date,
    periodBasis: z.enum(['WORK_DATE', 'ELIGIBLE_DATE']),
    approvalId: uuid.nullable(),
    finalTransitionId: uuid.nullable(),
    lineageHash: hash.nullable(),
    sourceCurrent: z.boolean(),
    providerReserved: z.literal(true).optional(),
    provider: z.object({exportId:uuid.nullable(),available:z.boolean(),status:z.enum(['accepted','unconfirmed','permanently_rejected']).nullable()}).strict().optional(),
    artifactId: uuid.nullable(),
    lines: z.array(line),
    control: control.nullable(),
  })
  .strict();
const standardSource=sourceBase.refine((v) => {
    if (
      v.periodStart > v.periodEnd ||
      (v.sourceType &&
        (!hasRatePermission(sourceGrant(v.sourceType)) || v.periodBasis !== 'ELIGIBLE_DATE')) ||
      v.lines.some((x) => ('sourceType' in x?x.sourceType:undefined)!==v.sourceType)
    )
      return false;
    if (['Exported', 'Billed/Confirmed'].includes(v.state) !== Boolean(v.artifactId)) return false;
    if (v.control === null) return !v.sourceCurrent;
    try {
      const total = invoiceDraftTotal(v.lines.map((x) => x.amount));
      return (
        total.lineCount === v.control.lineCount &&
        canonicalHours(total.amount) === canonicalHours(v.control.total) &&
        v.control.currency === v.currency &&
        v.lines.every(
          (x, n) =>
            x.sequence === n + 1 &&
            x.currency === v.currency &&
            ('sourceType' in x
              ? v.sourceType === x.sourceType &&
                hasRatePermission(sourceGrant(x.sourceType)) &&
                v.periodBasis === 'ELIGIBLE_DATE' &&
                (x.sourceType!=='FIXED_FEE_INSTALLMENT' || x.dueOn<=x.eligibleDate) &&
                x.eligibleDate >= v.periodStart &&
                x.eligibleDate <= v.periodEnd
              : !v.sourceType &&
                (v.periodBasis === 'WORK_DATE' ? x.workDate : x.eligibleDate) >= v.periodStart &&
                (v.periodBasis === 'WORK_DATE' ? x.workDate : x.eligibleDate) <= v.periodEnd),
        )
      );
    } catch {
      return false;
    }
  });
const creditLine=tmLine.omit({snapshotId:true,workDate:true}).extend({
  sourceType:z.literal('FULL_LINE_REVERSAL'),eventVersion:z.literal(1),decisionId:uuid,originalBatchId:uuid,originalArtifactId:uuid,
  originalArtifactSha256:hash,originalLineId:uuid,originalEventId:uuid,originalItemVersion:z.literal(1),amount:creditAmount,
});
const creditSourceForExport=sourceBase.extend({sourceType:z.literal('FULL_LINE_REVERSAL'),state:z.enum(['Approved','Exported','Billed/Confirmed']),
  lines:z.array(creditLine).min(1).max(50),control:control.extend({total:creditAmount}),periodBasis:z.literal('ELIGIBLE_DATE'),
  approvalId:uuid,finalTransitionId:uuid,lineageHash:hash}).refine(v=>{
  try{
    const totals=renderCreditCsv({...v,batchId:v.id});
    return v.control.total===totals.total && v.control.currency===v.currency && v.control.lineCount===v.lines.length &&
      (v.state!=='Approved')===Boolean(v.artifactId);
  }catch{return false;}
});
const source=z.union([standardSource,creditSourceForExport]);
const artifact = z
    .object({
      id: uuid,
      batchId: uuid,
      approvalId: uuid,
      finalTransitionId: uuid,
      lineageHash: hash,
      schemaVersion: schema,
      version: z.literal(1),
      sha256: hash,
      lineCount: z.number().int().positive(),
      currency: z.string().regex(/^[A-Z]{3}$/),
      total: z.union([money,creditAmount]),
      actorId: uuid,
      activeRole: id,
      requestId: uuid,
      reason,
      operationId: id,
      generatedAt: instant,
      payloadBase64: z.string().regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
    })
    .strict().refine(v=>v.total.startsWith('-')===(v.schemaVersion===CREDIT_CSV_SCHEMA)),
  failure = z
    .object({
      id: uuid,
      batchId: uuid,
      code: z.literal('ARTIFACT_GENERATION_FAILED'),
      actorId: uuid,
      activeRole: id,
      requestId: uuid,
      reason,
      operationId: id,
      createdAt: instant,
    })
    .strict();
export type InvoiceCsvSource = z.infer<typeof source>;
export const invoiceSchemaFor = (batch: InvoiceCsvSource) => ({
  FIXED_FEE_INSTALLMENT:'workos.invoice-fixed-fee-csv/2',
  MANAGED_SERVICE_PERIOD:'workos.invoice-service-period-csv/1',
  MANAGED_SERVICE_UNIT:'workos.invoice-service-unit-csv/1',
  RETAINER_PERIOD:'workos.invoice-retainer-csv/1',
  FULL_LINE_REVERSAL:'workos.invoice-credit-csv/1',
  MILESTONE_ACCEPTANCE:'workos.invoice-milestone-csv/1',
  TM_SNAPSHOT:'workos.invoice-tm-csv/1',
} as const)[batch.sourceType ?? 'TM_SNAPSHOT'];
// A non-current source can still have a provider receipt to recover. The
// server decides whether to send the reserved bytes or only look up a receipt.
export function reviewableProviderReservation(batch: InvoiceCsvSource) {
  const parsed = source.safeParse(batch);
  if (!parsed.success) return false;
  const b = parsed.data;
  return b.state === 'Approved' && b.providerReserved === true && !!b.provider?.exportId &&
    b.provider.available && (b.provider.status === null || b.provider.status === 'unconfirmed') &&
    !!b.control && !!b.approvalId && !!b.finalTransitionId && !!b.lineageHash && !b.artifactId;
}

export type InvoiceCsvArtifact = z.infer<typeof artifact>;
// A valid digest binds the bytes to the artifact. Also bind that artifact
// to the approval the operator inspected. Historical sources can lose their
// live rendering controls while the accepted artifact remains retrievable.
function matchesInspectedBatch(a: InvoiceCsvArtifact, b: InvoiceCsvSource) {
  if (a.batchId!==b.id || a.approvalId!==b.approvalId || a.finalTransitionId!==b.finalTransitionId ||
      a.lineageHash!==b.lineageHash || a.currency!==b.currency || a.schemaVersion!==invoiceSchemaFor(b) ||
      a.lineCount!==b.lines.length || (b.provider?.exportId && a.requestId!==b.provider.exportId)) return false;
  if (!b.control) return !b.sourceCurrent;
  return a.lineCount===b.control.lineCount && a.currency===b.control.currency &&
    (a.schemaVersion===CREDIT_CSV_SCHEMA ? a.total===b.control.total : canonicalHours(a.total)===canonicalHours(b.control.total));
}

export type InvoiceCsvOperation = {
  requestId: string;
  batchId: string;
  approvalId: string;
  finalTransitionId: string;
  lineageHash: string;
  schemaVersion: 'workos.invoice-tm-csv/1' | 'workos.invoice-milestone-csv/1' | 'workos.invoice-credit-csv/1' | 'workos.invoice-retainer-csv/1' | 'workos.invoice-service-unit-csv/1' | 'workos.invoice-service-period-csv/1' | 'workos.invoice-fixed-fee-csv/2';
  expectedLineCount: number;
  expectedTotal: string;
  reason: string;
};
const operation = z
    .object({
      requestId: uuid,
      batchId: uuid,
      approvalId: uuid,
      finalTransitionId: uuid,
      lineageHash: hash,
      schemaVersion: schema,
      expectedLineCount: z.number().int().min(1).max(1000000),
      expectedTotal:z.union([money,creditAmount]),
      reason,
    })
    .strict(),
  bad = (): never => {
    throw new ApiClientError('Invoice CSV response could not be confirmed. Read the original receipt.', {
      status: 503,
    });
  };
const current = (c: RateContext | null, kind: 'view' | 'create' | 'recover' | 'confirm') => {
  const keys = [
    'commercial.contracts.view',
    'commercial.tm_billing.view',
    'commercial.invoice_drafts.view',
    'commercial.invoice_export.view',
    'employees.view',
    'notifications.view',
    ...(kind === 'create'
      ? ['commercial.invoice_export.create']
      : kind === 'recover'
        ? ['commercial.invoice_export.recover_notices']
        : kind === 'confirm'
          ? ['commercial.invoice_batch.confirm']
          : []),
  ];
  if (!c || !isRateContextCurrent(c) || !keys.every(hasRatePermission))
    throw new ApiClientError('Current invoice export scope or permission changed.', { status: 403 });
  return c;
};
const call = async (
  method: 'GET' | 'POST',
  path: string,
  c: RateContext | null,
  kind: 'view' | 'create' | 'recover' | 'confirm',
  body?: object,
) => {
  const ctx = current(c, kind),
    ownerKey = Array.from(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(ctx.ownerIdentity))),
      ),
    )
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('');
  current(ctx, kind);
  const raw = await api.requestWithContext<unknown>(
    method,
    '/api/v1/invoice-csv' + path,
    body ? { ...body, expectedOwnerKey: ownerKey } : undefined,
    ctx,
  );
  current(ctx, kind);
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
const decodeBase64 = (v: string) => {
  try {
    const text = atob(v),
      bytes = Uint8Array.from(text, (x) => x.charCodeAt(0));
    if (btoa(text) !== v) return bad();
    return bytes;
  } catch {
    return bad();
  }
};
const checkArtifact = async (a: InvoiceCsvArtifact) => {
  if(a.schemaVersion===CREDIT_CSV_SCHEMA){
    const bytes=decodeBase64(a.payloadBase64);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
    if(digest!==a.sha256) return bad();
    try{verifyCreditCsv(new TextDecoder('utf-8',{fatal:true}).decode(bytes),a);}catch{return bad();}
    return bytes;
  }
  if(a.schemaVersion==='workos.invoice-fixed-fee-csv/2') {
    if(!hasRatePermission('commercial.fixed_fee_eligibility.issue')) return bad();
    try {return await verifyFixedFeeInvoiceCsv({...a,total:a.total});} catch {return bad();}
  }
  if(a.schemaVersion==='workos.invoice-service-period-csv/1') {
    if(!hasRatePermission('commercial.service_periods.issue')) return bad();
    try {return await verifyPeriodInvoiceCsv({...a,total:a.total});} catch {return bad();}
  }
  if(a.schemaVersion==='workos.invoice-service-unit-csv/1') {
    if(!hasRatePermission('commercial.service_units.issue')) return bad();
    try {return await verifyServiceInvoiceCsv({...a,total:a.total});} catch {return bad();}
  }
  if (a.schemaVersion === 'workos.invoice-retainer-csv/1') {
    if (!hasRatePermission('commercial.retainer_eligibility.issue')) return bad();
    try {return await verifyRetainerInvoiceCsv({...a,total:a.total});} catch {return bad();}
  }
  if (a.schemaVersion === 'workos.invoice-milestone-csv/1') {
    if (!hasRatePermission('commercial.milestone_billing.view')) return bad();
    try {
      return await verifyMilestoneInvoiceCsv({...a,total:a.total});
    } catch {
      return bad();
    }
  }
  try {
    const bytes = decodeBase64(a.payloadBase64),
      digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('');
    if (digest !== a.sha256) return bad();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      rows = text.split('\r\n'),
      head =
        'schema_version,batch_id,line_id,line_sequence,item_id,item_version,event_id,snapshot_id,billing_evidence_b64,client_id_b64,contract_id_b64,engagement_id_b64,work_date,eligible_date,currency,amount,period_start,period_end,period_basis';
    if (rows[0] !== head || rows.at(-1) !== '' || rows.length !== a.lineCount + 2) return bad();
    const amounts: string[] = [],
      acceptLineage = createInvoiceLineageCheck('snapshotId');
    let sourceIdentity: string | null = null;
    for (const [n, row] of rows.slice(1, -1).entries()) {
      const c = row.split(',');
      if (
        c.length !== 19 ||
        c[0] !== a.schemaVersion ||
        c[1] !== a.batchId ||
        !uuid.safeParse(c[2]).success ||
        c[3] !== String(n + 1) ||
        !uuid.safeParse(c[4]).success ||
        c[5] !== '1' ||
        !uuid.safeParse(c[6]).success ||
        !uuid.safeParse(c[7]).success ||
        !acceptLineage({lineId: c[2], itemId: c[4], eventId: c[6], snapshotId: c[7]}) ||
        !date.safeParse(c[12]).success ||
        !date.safeParse(c[13]).success ||
        c[14] !== a.currency ||
        !money.safeParse(c[15]).success ||
        !date.safeParse(c[16]).success ||
        !date.safeParse(c[17]).success ||
        c[16] > c[17] ||
        !['WORK_DATE', 'ELIGIBLE_DATE'].includes(c[18]) ||
        (c[18] === 'WORK_DATE' ? c[12] : c[13]) < c[16] ||
        (c[18] === 'WORK_DATE' ? c[12] : c[13]) > c[17]
      )
        return bad();
      const decoded = c.slice(8, 12).map((value) => {
        if (!value.startsWith('b64:') || !value.slice(4)) return bad();
        return new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64(value.slice(4)));
      });
      const identity = JSON.stringify([...decoded.slice(1), ...c.slice(16, 19)]);
      if (sourceIdentity !== null && sourceIdentity !== identity) return bad();
      sourceIdentity = identity;
      const e = billingEvidence.safeParse(JSON.parse(decoded[0]));
      if (
        !e.success ||
        e.data.snapshotId !== c[7] ||
        e.data.engagementId !== decoded[3] ||
        e.data.workDate !== c[12] ||
        e.data.currency !== c[14] ||
        canonicalHours(e.data.amount) !== canonicalHours(c[15]) ||
        e.data.references.find((x) => x.entityType === 'Project')?.entityId !== e.data.projectId ||
        e.data.references.find((x) => x.entityType === 'Engagement')?.entityId !== decoded[3] ||
        e.data.references.find((x) => x.entityType === 'Contract')?.entityId !== decoded[2] ||
        new Set(e.data.references.map((x) => x.entityType)).size !== 3 ||
        new Set(e.data.references.map((x) => x.contractVersionId)).size !== 1 ||
        !id.safeParse(decoded[1]).success
      )
        return bad();
      amounts.push(c[15]);
    }
    const sum = invoiceDraftTotal(amounts);
    if (sum.lineCount !== a.lineCount || canonicalHours(sum.amount) !== canonicalHours(a.total)) return bad();
    return bytes;
  } catch {
    return bad();
  }
};
const recoveryTarget = z
  .object({ id: uuid, kind: z.enum(['event', 'producer']), policyId: uuid, createdAt: instant })
  .strict();
const recovery = z
  .object({
    id: uuid,
    batchId: uuid,
    policyId: uuid,
    eventId: uuid.nullable(),
    producerFailureId: uuid.nullable(),
    actorId: uuid,
    activeRole: id,
    requestId: uuid,
    reason,
    operationId: id,
    createdAt: instant,
  })
  .strict()
  .refine((v) => Boolean(v.eventId) !== Boolean(v.producerFailureId));
export type InvoiceNoticeRecoveryReceipt = z.infer<typeof recovery>;
export type InvoiceNoticeRecoveryTarget = z.infer<typeof recoveryTarget>;
export type InvoiceNoticeRecoveryOperation = {
  requestId: string;
  batchId: string;
  policyId: string;
  eventId: string | null;
  producerFailureId: string | null;
  reason: string;
};
const confirmation = z
  .object({
    id: uuid,
    sourceType: z.enum(['MILESTONE_ACCEPTANCE','FULL_LINE_REVERSAL','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD','FIXED_FEE_INSTALLMENT']).optional(),
    batchId: uuid,
    artifactId: uuid,
    artifactVersion: z.literal(1),
    artifactSha256: hash,
    currency: z.string().regex(/^[A-Z]{3}$/),
    total: z.union([money,creditAmount]),
    method: z.literal('MANUAL_ATTESTATION'),
    reference: id,
    actorId: uuid,
    activeRole: id,
    requestId: uuid,
    reason,
    operationId: id,
    confirmedAt: instant,
  })
  .strict()
  .refine((v) => {
    try {
      return (
        (!v.sourceType || v.sourceType === 'FULL_LINE_REVERSAL' || hasRatePermission(sourceGrant(v.sourceType))) &&
        !/[\u0000-\u001f\u007f-\u009f]/u.test(v.reference) &&
        validConfirmationTotal(v.total,v.sourceType)
      );
    } catch {
      return false;
    }
  });
const confirmationSource = z
  .object({
    sourceType: z.enum(['MILESTONE_ACCEPTANCE','FULL_LINE_REVERSAL','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD','FIXED_FEE_INSTALLMENT']).optional(),
    batchId: uuid,
    state: z.enum(['Exported', 'Billed/Confirmed']),
    artifactId: uuid,
    artifactVersion: z.literal(1),
    artifactSha256: hash,
    currency: z.string().regex(/^[A-Z]{3}$/),
    total: z.union([money,creditAmount]),
  })
  .strict()
  .refine((v) => {
    try {
      return (
        (!v.sourceType || v.sourceType === 'FULL_LINE_REVERSAL' || hasRatePermission(sourceGrant(v.sourceType))) &&
        validConfirmationTotal(v.total,v.sourceType)
      );
    } catch {
      return false;
    }
  });
export type InvoiceConfirmationSource = z.infer<typeof confirmationSource>;
export type InvoiceConfirmation = z.infer<typeof confirmation>;
export type InvoiceConfirmationOperation = {
  sourceType?: 'MILESTONE_ACCEPTANCE'|'FULL_LINE_REVERSAL'|'RETAINER_PERIOD'|'MANAGED_SERVICE_UNIT'|'MANAGED_SERVICE_PERIOD'|'FIXED_FEE_INSTALLMENT';
  requestId: string;
  batchId: string;
  artifactId: string;
  artifactVersion: 1;
  artifactSha256: string;
  currency: string;
  total: string;
  reference: string;
  reason: string;
};
function matchesAttestationArtifact(
  record: InvoiceConfirmationSource | InvoiceConfirmation,
  op: InvoiceConfirmationOperation,
) {
  return record.sourceType === op.sourceType && record.batchId === op.batchId &&
    record.artifactId === op.artifactId && record.artifactVersion === op.artifactVersion &&
    record.artifactSha256 === op.artifactSha256 && record.currency === op.currency && record.total === op.total;
}

function matchesAttestation(
  receipt: InvoiceConfirmation,
  op: InvoiceConfirmationOperation,
  owner: { actorUserId: string; activeRole: string },
) {
  return matchesAttestationArtifact(receipt, op) && receipt.requestId === op.requestId &&
    receipt.reference === op.reference && receipt.reason === op.reason &&
    receipt.actorId === owner.actorUserId && receipt.activeRole === owner.activeRole;
}

export { captureRateContext };
const chargeAdjustment = z.enum(['Discount','Write-off']);
const reversalRequest = z.object({
  kind: chargeAdjustment.optional(), amount: money.optional(),
  id: uuid, lineId: uuid, artifactId: uuid, confirmationId: uuid.nullable(),
  reason: z.string().min(3).max(1000), actorId: uuid, activeRole: z.string().min(1), createdAt: z.string().datetime(),
}).strict();
const reviewPath = (batchId:string, request:z.infer<typeof reversalRequest>) =>
  '/batches/' + batchId + '/lines/' + request.lineId + (request.kind ? '/adjustments/' + request.id : '/reversal-request');
export type InvoiceLineReversalRequest = z.infer<typeof reversalRequest>;
const reviewRoute = z.discriminatedUnion('status', [
  z.object({ status: z.literal('NO_REVERSAL_POLICY') }).strict(),
  z.object({ status: z.literal('REVIEWERS_UNAVAILABLE') }).strict(),
  z.object({
    status: z.literal('AVAILABLE'), policyId: uuid, effectiveFrom: date,
    stages: z.array(z.object({ userId: uuid, role: z.string().min(1) }).strict()).min(1).max(10),
  }).strict(),
]);
const submittedReview = z.object({
  id: uuid, requestId: uuid, policyId: uuid, confirmationId: uuid.nullable(), reviewerId: uuid,
  reviewerRole: id, createdAt: instant, state: z.enum(['Pending','Approved','Rejected','Superseded']).optional(),
  sequence:z.number().int().min(0).max(10).optional(),
  replacement:z.object({supersedesId:uuid,replacementRequestId:uuid,sequence:z.number().int().min(0).max(9),
    reason:z.string().min(3).max(1000)}).strict().optional(),
}).strict();
export type SubmittedReversalReview = z.infer<typeof submittedReview>;
export type InvoiceReversalRoute = z.infer<typeof reviewRoute>;

const creditSource = z.object({ reviewId:uuid, decisionId:uuid, originalEventId:uuid, confirmationId:uuid.nullable(),
  currency:z.string().regex(/^[A-Z]{3}$/), amount:creditAmount }).strict();
const creditReceipt = z.object({eventId:uuid,itemId:uuid,eligibleOn:date,currency:z.string().regex(/^[A-Z]{3}$/),amount:creditAmount,
  decisionId:uuid,originalEventId:uuid,confirmationId:uuid.nullable(),actorId:uuid,activeRole:id,reason:z.string().min(3).max(1000)}).strict();
export type ReversalCredit = {source:z.infer<typeof creditSource>;receipt:z.infer<typeof creditReceipt>|null;eligibleOn:string};
const issuedCredit = z.object({
  kind:z.enum(['Discount','Write-off']).optional(),
  itemId:uuid, eventId:uuid, eligibleOn:date, currency:z.string().regex(/^[A-Z]{3}$/), amount:creditAmount,
  originalEventId:uuid, lineId:uuid, batchId:uuid, decisionId:uuid, correctionBatchId:uuid.nullable(), correctionReviewId:uuid.nullable().optional(),correctionState:z.enum(['Draft','Under Review','Approved','Exported','Billed/Confirmed']).nullable(),
}).strict();
export type IssuedCredit = z.infer<typeof issuedCredit>;
const correctionEvidence=z.object({
  ...envelope,originalId:uuid,
  header:z.object({batchId:uuid,engagementId:id,currency:z.string().regex(/^[A-Z]{3}$/),ownerId:uuid,ownerRole:id,
    ownerCurrent:z.boolean(),state:z.enum(['Draft','Under Review','Approved','Exported','Billed/Confirmed','Cancelled']),lineageHash:hash,periodStart:date,periodEnd:date,total:creditAmount}).strict(),
  lines:z.array(z.object({lineId:uuid,sequence:z.number().int().positive(),itemId:uuid,itemVersion:z.literal(1),eventId:uuid,eventVersion:z.literal(1),
    eligibleOn:date,amount:creditAmount,currency:z.string().regex(/^[A-Z]{3}$/),decisionId:uuid,originalEventId:uuid,originalLineId:uuid,
    artifactId:uuid,artifactSha256:hash,reserved:z.boolean()}).strict()).min(1).max(50),
}).strict();
export type CorrectionEvidence=z.infer<typeof correctionEvidence>;
const creditLink=z.object({kind:z.enum(['Discount','Write-off']).optional(),applicationAttested:z.boolean(),originalArtifactId:uuid,originalLineId:uuid,artifactId:uuid,batchId:uuid,lineId:uuid,sha256:hash,currency:z.string().regex(/^[A-Z]{3}$/),amount:creditAmount}).strict();
export type CreditExportLink=z.infer<typeof creditLink>;
const exactProduct = z.string().regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,8})?$/);
const linePricing = z.object({
  batchId:uuid,lineId:uuid,snapshotId:uuid,policyId:uuid,policyEffectiveFrom:date,billingAdoptionId:uuid,rateCandidateId:uuid,
  rateFrom:date,rateTo:date,workDate:date,version:z.enum(['governed-tm/1','governed-tm/2']),currency:z.string().regex(/^[A-Z]{3}$/),
  hours:money,rate:money,rawAmount:exactProduct,ceiling:money.nullable(),roundingBasis:exactProduct,
  rounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']),precision:z.number().int().min(0).max(4),amount:money,
}).strict();
export type InvoiceLinePricing=z.infer<typeof linePricing>;
const poCommitment=z.object({number:id,currency:z.string().regex(/^[A-Z]{3}$/),orderValue:money,amount:money,
  committed:money,consumed:money,remaining:money,warning:z.boolean(),warningPercent:money,actorId:uuid,activeRole:id,reason:z.string().min(3)}).strict();
export type PoCommitment=z.infer<typeof poCommitment>;
export const canAssignPurchaseOrder=()=>['commercial.contracts.manage','commercial.purchase_orders.release','commercial.invoice_drafts.prepare'].every(hasRatePermission);
export type InvoiceExportNoticeSource = Pick<InvoiceCsvArtifact, 'batchId' | 'requestId' | 'actorId' | 'activeRole'> & {
  failed: boolean;
};

export const invoiceCsv = {
  purchaseOrder:async(batchId:string,lineId:string,c:RateContext,command?:{number:string;reason:string})=>{
    if(!canAssignPurchaseOrder())return bad();
    const raw=await call(command?'POST':'GET','/batches/'+batchId+'/lines/'+lineId+'/purchase-order',c,'view',command);
    const parsed=z.object({...envelope,batchId:uuid,lineId:uuid,commitment:poCommitment.nullable(),
      ...(command?{replayed:z.boolean()}:{})}).strict().safeParse(raw);
    if(!parsed.success || parsed.data.batchId!==batchId || parsed.data.lineId!==lineId ||
       (command && (parsed.data.commitment?.number!==command.number || parsed.data.commitment?.reason!==command.reason ||
        parsed.data.commitment?.actorId!==parsed.data.actorUserId || parsed.data.commitment?.activeRole!==parsed.data.activeRole)))return bad();
    return parsed.data.commitment;
  },

  linePricing:async(batchId:string,line:z.infer<typeof tmLine>,c:RateContext)=>{
    if(!hasRatePermission('commercial.rate_candidates.view'))return bad();
    const raw=await call('GET','/batches/'+batchId+'/lines/'+line.lineId+'/pricing',c,'view');
    const result=z.object({...envelope,pricing:linePricing}).strict().safeParse(raw);
    if(!result.success)return bad();
    const p=result.data.pricing;
    if(p.batchId!==batchId || p.lineId!==line.lineId || p.snapshotId!==line.snapshotId || p.workDate!==line.workDate ||
      p.currency!==line.currency || canonicalHours(p.amount)!==canonicalHours(line.amount) ||
      p.policyEffectiveFrom>p.workDate || p.rateFrom>p.workDate || p.workDate>p.rateTo ||
      (p.version==='governed-tm/2')!==(p.ceiling!==null) ||
      (p.version==='governed-tm/1' && p.rawAmount!==p.roundingBasis))return bad();
    return p;
  },
  correctionBatches:async(engagementId:string,after:string|null,c:RateContext,purpose?:'confirmation')=>{
    const q=new URLSearchParams({engagementId});if(purpose)q.set('purpose',purpose);if(after)q.set('after',after);
    const raw=await call('GET','/correction-batches?'+q,c,'view');
    const result=z.object({...envelope,engagementId:id,nextAfter:uuid.nullable(),batches:z.array(z.object({id:uuid,currency:z.string().regex(/^[A-Z]{3}$/),
      state:z.enum(['Approved','Exported','Billed/Confirmed'])}).strict()).max(50)}).strict().safeParse(raw);
    if(!result.success || result.data.engagementId!==engagementId) return bad();
    return result.data;
  },
  exportedCredits:async(original:InvoiceCsvSource,after:string|null,c:RateContext)=>{
    const raw=await call('GET','/batches/'+original.id+'/exported-credits'+(after?'?after='+after:''),c,'view');
    const result=z.object({...envelope,originalBatchId:uuid,nextAfter:uuid.nullable(),lines:z.array(creditLink).max(50)}).strict().safeParse(raw);
    if(!result.success || result.data.originalBatchId!==original.id || result.data.lines.some(x=>x.originalArtifactId!==original.artifactId ||
      !original.lines.some(l=>l.lineId===x.originalLineId && l.currency===x.currency && (x.kind ? compareHours(x.amount.slice(1),l.amount)<=0 : x.amount==='-'+l.amount))))return bad();
    return result.data;
  },
  correctionEvidence: async (item:IssuedCredit,engagementId:string,ctx:RateContext) => {
    const raw=await call('GET','/batches/'+item.batchId+'/correction-drafts/'+item.correctionBatchId,ctx,'view');
    const result=correctionEvidence.safeParse(raw);
    if(!result.success) return bad();
    const {header,lines,originalId}=result.data;
    if(originalId!==item.batchId || header.batchId!==item.correctionBatchId || header.engagementId!==engagementId || header.currency!==item.currency ||
      !lines.some(x=>x.itemId===item.itemId && x.eventId===item.eventId && x.originalLineId===item.lineId && x.amount===item.amount && x.decisionId===item.decisionId && x.originalEventId===item.originalEventId) ||
      lines.some((x,i)=>x.sequence!==i+1 || x.currency!==header.currency || x.eligibleOn<header.periodStart || x.eligibleOn>header.periodEnd ||
        x.artifactId!==lines[0].artifactId || x.artifactSha256!==lines[0].artifactSha256) ||
      new Set(lines.map(x=>x.itemId)).size!==lines.length || header.total!=='-'+invoiceDraftTotal(lines.map(x=>x.amount.slice(1))).amount) return bad();
    return result.data;
  },
  correctionDraft: async (originalId:string, requestId:string, why:string, selection:string[]|string, ctx:RateContext,expectedState:'Draft'|'Under Review'|'Approved'='Draft',expectedReviewId?:string) => {
    const cancelling=typeof selection==='string';
    const body=cancelling?{batchId:selection,expectedState,...(expectedState==='Under Review'?{expectedReviewId}:{})}:{itemIds:selection};
    const raw=await call('POST','/batches/'+originalId+'/correction-drafts'+(cancelling?'/cancel':''),ctx,'view',{requestId,reason:why,...body});
    const parsed=z.object({...envelope,originalId:uuid,replayed:z.boolean(),receipt:z.object({
      batchId:uuid,itemIds:z.array(uuid).min(1).max(50),currency:z.string().regex(/^[A-Z]{3}$/),total:creditAmount,state:z.enum(['Draft','Under Review','Approved','Exported','Billed/Confirmed','Cancelled']),
    }).strict()}).strict().safeParse(raw);
    if(!parsed.success || parsed.data.originalId!==originalId) return bad();
    const receipt=parsed.data.receipt;
    if(cancelling ? (receipt.batchId!==selection || receipt.state!=='Cancelled') :
      JSON.stringify(receipt.itemIds)!==JSON.stringify([...selection].sort())) return bad();
    return receipt;
  },
  issuedCredits: async (engagementId:string, after:string|null, c:RateContext) => {
    const params = new URLSearchParams({engagementId});
    if(after) params.set('after',after);
    const raw = await call('GET','/issued-credits?'+params,c,'view');
    const parsed = z.object({...envelope, engagementId:id, credits:z.array(issuedCredit).max(50), nextAfter:uuid.nullable()}).strict().safeParse(raw);
    if(!parsed.success || parsed.data.engagementId!==engagementId) return bad();
    const {credits,nextAfter} = parsed.data;
    if(credits.some((row,i)=>row.itemId <= (i ? credits[i-1].itemId : after ?? '')) ||
      (nextAfter!==null && (credits.length!==50 || credits[49].itemId!==nextAfter))) return bad();
    return {credits,nextAfter};
  },
  reversalCredit: async (batch:InvoiceCsvSource, lineId:string, requestId:string, reviewId:string, c:RateContext, write?:{credit:ReversalCredit;reason:string}, adjustmentAmount?:string):Promise<ReversalCredit> => {
    const line=batch.lines.find(l=>l.lineId===lineId);
    if (!line || !hasRatePermission('commercial.invoice_drafts.prepare') || (write && !hasRatePermission('commercial.reversal_eligibility.create'))) return bad();
    const path='/batches/'+batch.id+'/lines/'+lineId+(adjustmentAmount ? '/adjustments/'+uuid.parse(requestId) : '/reversal-request')+'/eligibility';
    const data=write?{reviewId,decisionId:write.credit.source.decisionId,confirmationId:write.credit.source.confirmationId,eligibleOn:write.credit.eligibleOn,reason:write.reason}:undefined;
    const raw=await call(write?'POST':'GET',path,c,'view',data);
    const result=z.object({...envelope,requestId:uuid,source:creditSource.nullable(),receipt:creditReceipt.nullable(),...(write?{replayed:z.boolean()}:{})}).strict().safeParse(raw);
    if(!result.success || result.data.requestId!==requestId || !result.data.source) return bad();
    const {source,receipt,serverDate}=result.data;
    if(source.reviewId!==reviewId || source.originalEventId!==line.eventId || source.currency!==line.currency || source.amount!=='-'+(adjustmentAmount ?? line.amount) ||
      (receipt && (receipt.decisionId!==source.decisionId || receipt.originalEventId!==source.originalEventId || receipt.currency!==source.currency || receipt.amount!==source.amount))) return bad();
    if(write && (!receipt || receipt.actorId!==result.data.actorUserId || receipt.activeRole!==result.data.activeRole ||
      receipt.eligibleOn!==data?.eligibleOn || receipt.reason!==write.reason || receipt.confirmationId!==data.confirmationId || receipt.decisionId!==data.decisionId)) return bad();
    return {source,receipt,eligibleOn:serverDate};
  },
  submittedReversal: async (batchId: string, request: InvoiceLineReversalRequest, c: RateContext, submission?: {
    policyId: string; inspectedState: 'Exported' | 'Billed/Confirmed'; firstReviewer: {userId: string; role: string};
  }) => {
    if (!hasRatePermission('commercial.invoice_drafts.prepare') || !uuid.safeParse(batchId).success) return bad();
    const path = reviewPath(batchId,request) + '/review';
    if (submission) {
      const raw = await call('POST', path, c, 'view', {
        requestId: request.id, policyId: submission.policyId, inspectedState: submission.inspectedState,
      });
      const record = z.object({ ...envelope, requestId: uuid, review: submittedReview, replayed: z.boolean() }).strict().safeParse(raw);
      if (!record.success || record.data.requestId !== request.id || record.data.review.requestId !== request.id ||
        record.data.review.policyId !== submission.policyId || record.data.review.reviewerId !== submission.firstReviewer.userId ||
        record.data.review.reviewerRole !== submission.firstReviewer.role ||
        record.data.review.state === 'Superseded' || record.data.review.replacement ||
        (request.confirmationId !== null && request.confirmationId !== record.data.review.confirmationId) ||
        Boolean(record.data.review.confirmationId) !== (submission.inspectedState === 'Billed/Confirmed')) return bad();
      return { review: record.data.review, canSubmit: false, recovery:null };
    }
    const raw = await call('GET', path, c, 'view');
    const result = z.object({ ...envelope, requestId: uuid, review: submittedReview.nullable(), canSubmit: z.boolean(),
      recovery:z.object({confirmationId:uuid.nullable()}).strict().optional() }).strict().safeParse(raw);
    if (!result.success || result.data.requestId !== request.id) return bad();
    const {review, canSubmit, recovery} = result.data;
    // Billing can add a confirmation between steps, but an already recorded ID must persist.
    if (review && (review.requestId !== request.id || review.state === 'Superseded' ||
      (request.confirmationId !== null && review.confirmationId !== request.confirmationId))) return bad();
    if (recovery && (!canSubmit || review?.state !== 'Pending' || review.sequence === undefined ||
      review.sequence >= 10 || (review.confirmationId !== null && recovery.confirmationId !== review.confirmationId))) return bad();
    return {review, canSubmit, recovery: recovery ?? null};
  },
  replaceReversalReview: async (batchId:string,request:InvoiceLineReversalRequest,review:SubmittedReversalReview,c:RateContext,input:{
    policyId:string;firstReviewer:{userId:string;role:string};confirmationId:string|null;replacementRequestId:string;reason:string;
  }) => {
    if (!hasRatePermission('commercial.invoice_drafts.prepare') || !uuid.safeParse(batchId).success ||
      review.requestId!==request.id || review.state!=='Pending' || review.sequence===undefined) return bad();
    const reason=input.reason.trim();
    const raw=await call('POST',reviewPath(batchId,request)+'/review/replacements',c,'view',{
      requestId:request.id,reviewId:review.id,expectedSequence:review.sequence,policyId:input.policyId,
      confirmationId:input.confirmationId,replacementRequestId:input.replacementRequestId,reason,
    });
    const result=z.object({...envelope,requestId:uuid,review:submittedReview,replayed:z.boolean()}).strict().safeParse(raw);
    if (!result.success || result.data.requestId!==request.id) return bad();
    const saved=result.data.review, receipt=saved.replacement;
    if (saved.id===review.id || saved.requestId!==request.id || saved.policyId!==input.policyId ||
      saved.confirmationId!==input.confirmationId || saved.reviewerId!==input.firstReviewer.userId ||
      saved.reviewerRole!==input.firstReviewer.role || !receipt || receipt.supersedesId!==review.id ||
      receipt.sequence!==review.sequence || receipt.replacementRequestId!==input.replacementRequestId || receipt.reason!==reason ||
      (!result.data.replayed && (saved.state!=='Pending' || saved.sequence!==0))) return bad();
    return saved;
  },
  reversalReviewHistory: async (batchId:string,request:InvoiceLineReversalRequest,reviewId:string,c:RateContext) => {
    if (!hasRatePermission('commercial.invoice_drafts.prepare') ||
      ![batchId,reviewId].every(value=>uuid.safeParse(value).success)) return bad();
    const raw=await call('GET',reviewPath(batchId,request)+'/review/history/'+reviewId,c,'view');
    const record=z.object({sequence:z.number().int().min(1).max(9),actorId:uuid,activeRole:id,
      reason:z.string().min(3).max(1000),decision:z.literal('Approved'),createdAt:instant}).strict();
    const out=z.object({...envelope,requestId:uuid,review:submittedReview,decisions:z.array(record).max(9)}).strict().safeParse(raw);
    if (!out.success || out.data.requestId!==request.id || out.data.review.requestId!==request.id || out.data.review.id!==reviewId ||
      out.data.review.state!=='Superseded' || out.data.review.sequence!==out.data.decisions.length ||
      out.data.decisions.some((decision,index)=>decision.sequence!==index+1)) return bad();
    return out.data;
  },
  reversalReviewRoute: async (batchId: string, request: InvoiceLineReversalRequest, c: RateContext) => {
    if (!hasRatePermission('commercial.invoice_drafts.prepare') || !uuid.safeParse(batchId).success) return bad();
    const raw = await call('GET', reviewPath(batchId,request) + '/review-route', c, 'view');
    const out = z.object({ ...envelope, requestId: uuid, lineId: uuid, route: reviewRoute }).strict().safeParse(raw);
    if (!out.success || out.data.requestId !== request.id || out.data.lineId !== request.lineId) return bad();
    return out.data.route;
  },
  lineReversal: async (batchId: string, lineId: string, artifactId: string, c: RateContext, write?: {
    sha256: string; inspectedState: 'Exported' | 'Billed/Confirmed'; reason: string; adjustment?: { id:string; kind:'Discount'|'Write-off'; amount:string };
  }) => {
    if (!hasRatePermission('commercial.invoice_drafts.prepare') || ![batchId, lineId, artifactId].every(v => uuid.safeParse(v).success)) return bad();
    const { adjustment, ...data } = write ?? {};
    const path = '/batches/' + batchId + '/lines/' + lineId + (adjustment ? '/adjustments/' + uuid.parse(adjustment.id) : '/reversal-request');
    const raw = await call(write ? 'POST' : 'GET', path, c, 'view', write ? {
      ...data, artifactId, ...(adjustment ? {kind:adjustment.kind,amount:adjustment.amount} : {}),
    } : undefined);
    const chargeBalance = z.object({ currency: z.string().regex(/^[A-Z]{3}$/), remaining: money }).strict();
    const out = z.object({ ...envelope, request: reversalRequest.nullable(), chargeBalance: chargeBalance.nullable().optional(), adjustments:z.array(reversalRequest).optional(), ...(write ? { replayed: z.boolean() } : {}) }).strict().safeParse(raw);
    if (!out.success || (out.data.request && (out.data.request.lineId !== lineId || out.data.request.artifactId !== artifactId))) return bad();
    if (write && (!out.data.request || out.data.request.reason !== write.reason || out.data.request.actorId !== out.data.actorUserId ||
      out.data.request.activeRole !== out.data.activeRole || Boolean(out.data.request.confirmationId) !== (write.inspectedState === 'Billed/Confirmed'))) return bad();
    if (!adjustment && (out.data.request?.kind || out.data.request?.amount)) return bad();
    if (adjustment && (out.data.request?.id !== adjustment.id || out.data.request.kind !== adjustment.kind || out.data.request.amount !== adjustment.amount)) return bad();
    const adjustments = out.data.adjustments ?? [];
    if (adjustments.some(x => !x.kind || !x.amount || x.lineId !== lineId || x.artifactId !== artifactId)) return bad();
    return { request: out.data.request, chargeBalance: out.data.chargeBalance, adjustments };
  },
  reserveProvider: async (op: InvoiceCsvOperation, c: RateContext) => {
    if (!hasRatePermission('commercial.invoice_export.deliver')) return bad();
    const result=z.object({...envelope,exportId:uuid,replayed:z.boolean()}).strict().parse(
      await call('POST','/provider-exports',c,'create',operation.parse(op)));
    return result.exportId;
  },
  // The write receipt identifies an export, but only the scoped batch read
  // supplies its disposition and binds it to the inspected approval.
  providerReservation: async (inspected: InvoiceCsvSource, c: RateContext, receiptId?: string): Promise<InvoiceCsvSource> => {
    current(c,'create');
    if (!hasRatePermission('commercial.invoice_export.deliver') || inspected.state!=='Approved' ||
        !inspected.sourceCurrent || !inspected.control || !inspected.approvalId ||
        !inspected.finalTransitionId || !inspected.lineageHash) return bad();
    const batch=await invoiceCsv.source(inspected.id,c);
    current(c,'create');
    if (!hasRatePermission('commercial.invoice_export.deliver') || !batch.providerReserved || !batch.provider?.exportId ||
        (receiptId!==undefined && receiptId!==batch.provider.exportId) ||
        batch.approvalId!==inspected.approvalId || batch.finalTransitionId!==inspected.finalTransitionId ||
        batch.lineageHash!==inspected.lineageHash || batch.sourceType!==inspected.sourceType ||
        batch.clientId!==inspected.clientId || batch.contractId!==inspected.contractId ||
        batch.engagementId!==inspected.engagementId || batch.currency!==inspected.currency ||
        batch.periodBasis!==inspected.periodBasis || batch.periodStart!==inspected.periodStart ||
        batch.periodEnd!==inspected.periodEnd || batch.control?.lineCount!==inspected.control.lineCount ||
        batch.control.currency!==inspected.control.currency || batch.control.total!==inspected.control.total ||
        JSON.stringify(batch.lines)!==JSON.stringify(inspected.lines)) return bad();
    return batch;
  },
  deliverProvider: async (batch: InvoiceCsvSource, c: RateContext) => {
    const exportId=batch.provider?.exportId;
    if (!exportId || !hasRatePermission('commercial.invoice_export.deliver') || !reviewableProviderReservation(batch)) return bad();
    const raw=await call('POST','/provider-exports/'+exportId+'/deliver',c,'create',{});
    if (raw.artifact) {
      const a=artifact.parse(raw.artifact);
      if (!batch.control || !matchesInspectedBatch(a,batch)) return bad();
      const bytes=await checkArtifact(a);
      current(c,'create');
      return {status:'accepted' as const,verified:{artifact:a,bytes}};
    }
    if (raw.exportId!==exportId) return bad();
    return {status:z.enum(['unconfirmed','permanently_rejected']).parse(raw.deliveryStatus)};
  },
  source: async (batchId: string, c: RateContext | null) => {
    if (!uuid.safeParse(batchId).success) return bad();
    const out = z
      .object({ ...envelope, batch: source })
      .strict()
      .safeParse(await call('GET', '/batches/' + batchId, c, 'view'));
    if (!out.success || out.data.batch.id !== batchId) return bad();
    return out.data.batch;
  },
  run: async (op: InvoiceCsvOperation, c: RateContext | null, receipt = false) => {
    if (!operation.safeParse(op).success) return bad();
    const raw = await call(
        receipt ? 'GET' : 'POST',
        receipt ? '/receipts/' + op.requestId : '/exports',
        c,
        receipt ? 'view' : 'create',
        receipt ? undefined : op,
      ),
      out = z
        .object({
          ...envelope,
          artifact: artifact.nullable(),
          failure: failure.nullable(),
          ...(receipt ? {} : { replayed: z.boolean() }),
        })
        .strict()
        .safeParse(raw);
    if (!out.success || Boolean(out.data.artifact) === Boolean(out.data.failure)) return bad();
    const v = out.data.artifact ?? out.data.failure;
    if (
      !v ||
      v.batchId !== op.batchId ||
      v.requestId !== op.requestId ||
      v.reason !== op.reason ||
      v.actorId !== out.data.actorUserId ||
      v.activeRole !== out.data.activeRole
    )
      return bad();
    if (out.data.artifact) {
      const a = out.data.artifact;
      if (
        a.approvalId !== op.approvalId ||
        a.finalTransitionId !== op.finalTransitionId ||
        a.lineageHash !== op.lineageHash ||
        a.schemaVersion !== op.schemaVersion ||
        a.lineCount !== op.expectedLineCount ||
        (a.schemaVersion===CREDIT_CSV_SCHEMA ? a.total!==op.expectedTotal : canonicalHours(a.total)!==canonicalHours(op.expectedTotal))
      )
        return bad();
      return { artifact: a, bytes: await checkArtifact(a), failure: null };
    }
    return { artifact: null, bytes: null, failure: out.data.failure };
  },
  artifact: async (artifactId: string, c: RateContext | null) => {
    if (!uuid.safeParse(artifactId).success) return bad();
    const out = z
      .object({ ...envelope, artifact })
      .strict()
      .safeParse(await call('GET', '/artifacts/' + artifactId, c, 'view'));
    if (!out.success || out.data.artifact.id !== artifactId) return bad();
    const bytes=await checkArtifact(out.data.artifact);
    current(c,'view');
    return { artifact: out.data.artifact, bytes };
  },
  retainedArtifact: async (batch: InvoiceCsvSource, c: RateContext) => {
    if (!batch.artifactId || !['Exported','Billed/Confirmed'].includes(batch.state)) return bad();
    const verified=await invoiceCsv.artifact(batch.artifactId,c);
    if (!matchesInspectedBatch(verified.artifact,batch)) return bad();
    return verified;
  },
  confirmationSource: async (batchId: string, c: RateContext | null) => {
    if (!uuid.safeParse(batchId).success) return bad();
    const out = z
      .object({ ...envelope, source: confirmationSource, confirmation: confirmation.nullable() })
      .strict()
      .safeParse(await call('GET', '/confirmation-sources/' + batchId, c, 'confirm'));
    if (
      !out.success ||
      out.data.source.batchId !== batchId ||
      (out.data.source.state === 'Billed/Confirmed') !== Boolean(out.data.confirmation)
    )
      return bad();
    if (
      out.data.confirmation &&
      (out.data.confirmation.sourceType !== out.data.source.sourceType ||
        out.data.confirmation.batchId !== batchId ||
        out.data.confirmation.artifactId !== out.data.source.artifactId ||
        out.data.confirmation.artifactVersion !== out.data.source.artifactVersion ||
        out.data.confirmation.artifactSha256 !== out.data.source.artifactSha256 ||
        out.data.confirmation.currency !== out.data.source.currency ||
        out.data.confirmation.total !== out.data.source.total)
    )
      return bad();
    return out.data;
  },
  confirm: async (op: InvoiceConfirmationOperation, c: RateContext | null, receipt = false) => {
    const { sourceType, ...command } = op;
    if (
      (sourceType !== undefined && !['FULL_LINE_REVERSAL','MILESTONE_ACCEPTANCE','RETAINER_PERIOD','MANAGED_SERVICE_UNIT','MANAGED_SERVICE_PERIOD','FIXED_FEE_INSTALLMENT'].includes(sourceType)) ||
      (sourceType && sourceType !== 'FULL_LINE_REVERSAL' && !hasRatePermission(sourceGrant(sourceType))) ||
      !validInvoiceConfirmationCommand(command,sourceType)
    )
      return bad();
    const raw = await call(
        receipt ? 'GET' : 'POST',
        receipt ? '/confirmation-receipts/' + op.requestId : '/confirmations',
        c,
        'confirm',
        receipt ? undefined : command,
      ),
      out = z
        .object({ ...envelope, confirmation, ...(receipt ? {} : { replayed: z.boolean() }) })
        .strict()
        .safeParse(raw);
    if (!out.success) return bad();
    const x = out.data.confirmation;
    if (!matchesAttestation(x, op, out.data)) return bad();
    return x;
  },
  reconcileConfirmation: async (op: InvoiceConfirmationOperation, c: RateContext | null): Promise<
    {state: 'pending'} | {state: 'matched' | 'different'; receipt: InvoiceConfirmation}
  > => {
    const out = await invoiceCsv.confirmationSource(op.batchId, c);
    current(c, 'confirm');
    if (!matchesAttestationArtifact(out.source, op)) return bad();
    const receipt = out.confirmation;
    if (!receipt) return { state: 'pending' };
    if (receipt.requestId !== op.requestId) return { state: 'different', receipt };
    if (!matchesAttestation(receipt, op, out)) return bad();
    return { state: 'matched', receipt };
  },
  confirmationNotificationStatus: async (receipt: InvoiceConfirmation, c: RateContext | null, history = false) => {
    if (!confirmation.safeParse(receipt).success) return bad();
    const {requestId} = receipt;
    const status = z
      .object({
        requestId: uuid,
        batchId: uuid,
        eventId: uuid.nullable(),
        eventKey: z.literal('invoice_batch.exported_or_billed_confirmed').nullable(),
        state: z.enum(['EventUnavailable', 'DeliveryIncomplete', 'Recorded']),
        alertOutbox: z.null(),
        channelFailureRecorded: z.boolean().nullable().optional(),
      })
      .strict()
      .refine((v) => v.state === 'EventUnavailable'
        ? v.eventId === null && v.eventKey === null
        : v.eventId !== null && v.eventKey !== null);
    const out = z
      .object({ ...envelope, status })
      .strict()
      .safeParse(await call('GET', '/confirmation-notification-status/' + requestId + (history ? '?history=1' : ''), c, 'confirm'));
    if (!out.success || out.data.status.requestId !== requestId || out.data.status.batchId !== receipt.batchId ||
        out.data.actorUserId !== receipt.actorId || out.data.activeRole !== receipt.activeRole ||
        (history && out.data.status.channelFailureRecorded === undefined) ||
        (out.data.status.eventKey === null && out.data.status.channelFailureRecorded != null)) return bad();
    return out.data.status;
  },
  recoveryTargets: async (batchId: string, c: RateContext | null, after?: string) => {
    if (!uuid.safeParse(batchId).success || (after !== undefined && !uuid.safeParse(after).success)) return bad();
    const out = z
      .object({ ...envelope, batchId: uuid, after: uuid.nullable(), targets: z.array(recoveryTarget).max(20), nextAfter: uuid.nullable() })
      .strict()
      .safeParse(
        await call(
          'GET',
          '/notice-recovery-sources/' + batchId + (after ? '?after=' + after : ''),
          c,
          'recover',
        ),
      );
    if (!out.success || out.data.batchId !== batchId || out.data.after !== (after ?? null)) return bad();
    const { targets, nextAfter } = out.data;
    // Canonical UUIDs sort in the same order as the PostgreSQL keyset query.
    let previous = after?.toLowerCase() ?? '';
    for (const target of targets) {
      const currentId = target.id.toLowerCase();
      if (currentId <= previous) return bad();
      previous = currentId;
    }
    if (nextAfter !== null && (targets.length !== 20 || nextAfter !== targets[19].id)) return bad();
    return { targets, nextAfter };
  },
  recoveryReceipt: async (batchId: string, requestId: string, c: RateContext | null) => {
    if (!uuid.safeParse(batchId).success || !uuid.safeParse(requestId).success) return bad();
    const raw = await call('GET', '/notice-recovery-receipts/' + requestId, c, 'recover');
    const out = z.object({ ...envelope, recovery }).strict().safeParse(raw);
    if (
      !out.success ||
      out.data.recovery.requestId !== requestId ||
      out.data.recovery.batchId !== batchId ||
      out.data.recovery.actorId !== out.data.actorUserId ||
      out.data.recovery.activeRole !== out.data.activeRole
    ) return bad();
    return out.data.recovery;
  },
  recover: async (op: InvoiceNoticeRecoveryOperation, c: RateContext | null, receipt = false) => {
    if (
      !uuid.safeParse(op.requestId).success ||
      !uuid.safeParse(op.batchId).success ||
      !uuid.safeParse(op.policyId).success ||
      Boolean(op.eventId) === Boolean(op.producerFailureId) ||
      (op.eventId !== null && !uuid.safeParse(op.eventId).success) ||
      (op.producerFailureId !== null && !uuid.safeParse(op.producerFailureId).success) ||
      !reason.safeParse(op.reason).success
    )
      return bad();
    const { policyId, ...command } = op;
    if (receipt) {
      const record = await invoiceCsv.recoveryReceipt(op.batchId, op.requestId, c);
      if (record.policyId !== policyId || record.eventId !== op.eventId ||
          record.producerFailureId !== op.producerFailureId || record.reason !== op.reason) return bad();
      return record;
    }
    const raw = await call('POST', '/notice-recoveries', c, 'recover', { ...command, expectedPolicyId: policyId }),
      out = z
        .object({ ...envelope, recovery, replayed: z.boolean() })
        .strict()
        .safeParse(raw);
    if (
      !out.success ||
      out.data.recovery.requestId !== op.requestId ||
      out.data.recovery.batchId !== op.batchId ||
      out.data.recovery.policyId !== policyId ||
      out.data.recovery.eventId !== op.eventId ||
      out.data.recovery.producerFailureId !== op.producerFailureId ||
      out.data.recovery.reason !== op.reason ||
      out.data.recovery.actorId !== out.data.actorUserId ||
      out.data.recovery.activeRole !== out.data.activeRole
    )
      return bad();
    return out.data.recovery;
  },
  notificationStatus: async (requestId: string, c: RateContext | null, receipt?: InvoiceExportNoticeSource) => {
    if (!uuid.safeParse(requestId).success) return bad();
    const status = z
      .object({
        requestId: uuid,
        batchId: uuid,
        eventId: uuid.nullable(),
        eventKey: z
          .enum(['invoice_batch.export_failed', 'invoice_batch.exported_or_billed_confirmed'])
          .nullable(),
        state: z.enum(['EventUnavailable', 'DeliveryIncomplete', 'Recorded']),
        channelFailureRecorded: z.boolean().nullable().optional(),
        alertOutbox: z.enum(['Pending', 'Accepted', 'Unconfirmed', 'RouteUnavailable']).nullable(),
      })
      .strict()
      .refine(v => v.state === 'EventUnavailable'
        ? v.eventId === null && v.eventKey === null
        : v.eventId !== null && v.eventKey !== null);
    const out = z
      .object({ ...envelope, status })
      .strict()
      .safeParse(await call('GET', '/notification-status/' + requestId + (receipt ? '?history=1' : ''), c, 'view'));
    if (!out.success || out.data.status.requestId !== requestId) return bad();
    const result = out.data.status;
    if (result.eventKey !== 'invoice_batch.exported_or_billed_confirmed' && result.channelFailureRecorded != null) return bad();
    if (result.eventKey !== 'invoice_batch.export_failed' && result.alertOutbox !== null) return bad();
    if (receipt && (
      result.channelFailureRecorded === undefined ||
      receipt.requestId !== requestId || receipt.batchId !== result.batchId ||
      receipt.actorId !== out.data.actorUserId || receipt.activeRole !== out.data.activeRole ||
      (result.eventKey !== null && receipt.failed !== (result.eventKey === 'invoice_batch.export_failed'))
    )) return bad();
    return result;
  },
};
