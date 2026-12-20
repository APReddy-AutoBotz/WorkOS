import { formatNativeAmount } from '../lib/format';
import type { ReactNode } from 'react';
import type { InvoiceCsvArtifact, InvoiceCsvSource } from '../services/invoiceCsv';

function Fact({label, children}: {label: string; children: ReactNode}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-slate-600">{label}</dt>
      <dd className="mt-1 text-heading">{children}</dd>
    </div>
  );
}

export function InvoiceBatchSummary({batch}: {batch: InvoiceCsvSource}) {
  return (
    <header className="rounded-xl border border-border-light">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-t-xl bg-slate-50 p-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base">Batch review</h3>
            <span className="rounded-md border border-border-light bg-white px-2 py-1 text-xs font-bold text-heading">{batch.state}</span>
          </div>
          <p className="mt-1 font-mono text-xs text-slate-600">{batch.id}</p>
        </div>
        <div className="min-w-0 sm:text-right">
          <p className="text-xs font-semibold text-slate-600">Control total</p>
          <p className="text-xl font-bold tabular-nums text-heading">
            {batch.control ? batch.control.currency+' '+formatNativeAmount(batch.control.currency, batch.control.total) : 'Unavailable'}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-4 p-4 lg:grid-cols-4">
        <Fact label="Client">{batch.clientId}</Fact>
        <Fact label="Contract">{batch.contractId}</Fact>
        <Fact label={batch.periodBasis==='WORK_DATE'?'Work dates':'Eligibility dates'}>
          <span className="tabular-nums">{batch.periodStart}{batch.periodEnd!==batch.periodStart && <> to {batch.periodEnd}</>}</span>
        </Fact>
        <Fact label="Source">{batch.sourceCurrent?'Current':'No longer current'} · {batch.lines.length} {batch.lines.length===1?'line':'lines'}</Fact>
      </dl>
      <details className="border-t border-border-light px-4">
        <summary className="cursor-pointer py-3 font-semibold text-heading">Approval and lineage</summary>
        <dl className="grid gap-3 pb-4 sm:grid-cols-2">
          <Fact label="Final approval">{batch.approvalId ?? 'Unavailable'}</Fact>
          <Fact label="Decision">{batch.finalTransitionId ?? 'Unavailable'}</Fact>
          <div className="sm:col-span-2">
            <Fact label="Lineage hash"><code className="text-xs">{batch.lineageHash ?? 'Unavailable'}</code></Fact>
          </div>
        </dl>
      </details>
    </header>
  );
}

type Line = InvoiceCsvSource['lines'][number];

function sourceDescription(line: Line) {
  if (!('sourceType' in line)) return 'Snapshot '+line.snapshotId;
  switch (line.sourceType) {
    case 'FULL_LINE_REVERSAL': return 'Credit against original line '+line.originalLineId+' · artifact '+line.originalArtifactId;
    case 'FIXED_FEE_INSTALLMENT': return 'Fixed-fee installment '+line.installment+' due '+line.dueOn;
    case 'MANAGED_SERVICE_PERIOD': return 'Fixed-period review '+line.reviewId;
    case 'MANAGED_SERVICE_UNIT': return 'Service receipt '+line.evidenceId+' · review '+line.reviewId;
    case 'RETAINER_PERIOD': return 'Retainer statement '+line.statementId+' · review '+line.reviewId;
    case 'MILESTONE_ACCEPTANCE': return 'Milestone '+line.milestoneId;
  }
}

export function InvoiceLineSummary({line}: {line: Line}) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4>Line {line.sequence}</h4>
        <span className="font-bold tabular-nums text-heading">{line.currency} {formatNativeAmount(line.currency, line.amount)}</span>
      </div>
      <p className="text-slate-700">{sourceDescription(line)}</p>
      <dl className="grid gap-3 text-xs md:grid-cols-3">
        <Fact label="Line ID">{line.lineId}</Fact>
        <Fact label="Register item">{line.itemId}</Fact>
        <Fact label="Eligibility event">{line.eventId}</Fact>
      </dl>
    </>
  );
}

export function VerifiedInvoiceFile({artifact, disabled, onDownload}: {
  artifact: InvoiceCsvArtifact;
  disabled: boolean;
  onDownload: () => void;
}) {
  return (
    <section aria-label="Verified invoice CSV" className="rounded-xl border border-emerald-200 bg-success-bg p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base text-emerald-900">Verified invoice CSV</h3>
          <p className="font-semibold tabular-nums text-emerald-900">
            {artifact.currency} {formatNativeAmount(artifact.currency, artifact.total)} · {artifact.lineCount} {artifact.lineCount===1?'line':'lines'}
          </p>
        </div>
        <button type="button" disabled={disabled} onClick={onDownload}>Download verified invoice CSV</button>
      </div>
      <dl className="mt-4 grid gap-3 border-t border-emerald-200 pt-3 sm:grid-cols-2">
        <Fact label="Artifact">{artifact.id}</Fact>
        <Fact label="Schema">{artifact.schemaVersion}</Fact>
        <div className="sm:col-span-2">
          <Fact label="SHA-256"><code className="text-xs">{artifact.sha256}</code></Fact>
        </div>
      </dl>
    </section>
  );
}
