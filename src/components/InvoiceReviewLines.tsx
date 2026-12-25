import { formatNativeAmount } from '../lib/format';
import type { InvoiceApprovalSource } from '../services/invoiceBatchApprovals';
import { invoiceReviewLineDescription } from './invoiceReviewLineDescription';

export function InvoiceReviewLines({ lines }: Pick<InvoiceApprovalSource, 'lines'>) {
  return (
    <ul aria-label="Retained invoice lines" className="divide-y divide-border-light text-sm [overflow-wrap:anywhere]">
      {lines.map(line => (
        <li key={line.id} className="py-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 font-semibold text-heading">
            {'sourceType' in line ? (
              <span className="first-letter:uppercase">{invoiceReviewLineDescription(line)}</span>
            ) : (
              <span>Work <time dateTime={line.evidence.workDate}>{line.evidence.workDate}</time> · Line {line.sequence}</span>
            )}
            <span className="tabular-nums text-primary-strong">{line.currency} {formatNativeAmount(line.currency, line.amount)}</span>
          </div>
          {'sourceType' in line ? (
            <p className="mt-1 text-body">Item {line.itemId} version {line.itemVersion} · event {line.eventId}</p>
          ) : (
            <details className="text-body">
              <summary className="cursor-pointer py-2 font-medium text-heading focus-visible:outline-2">
                Line {line.sequence} references
              </summary>
              <p>Item {line.itemId} version {line.itemVersion} · event {line.eventId}</p>
              <p>Snapshot {line.snapshotId} · Work entry {line.evidence.entryId}</p>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
