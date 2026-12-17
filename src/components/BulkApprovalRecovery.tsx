import { useLayoutEffect, useRef, useState } from 'react';
import { ClipboardCheck, RefreshCw } from 'lucide-react';

export type DecisionResult = {key: string; label: string; status: string; outcome: string};

type Props = {
  count: number;
  check: () => Promise<DecisionResult[]>;
  isCurrent: () => boolean;
};

export function BulkApprovalRecovery({count, check, isCurrent}: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const [state, setState] = useState<'initial' | 'checking' | 'failed' | 'checked'>('initial');
  const [results, setResults] = useState<DecisionResult[]>([]);
  const checking = state === 'checking';
  const approved = results.filter(row => row.status === 'Approved').length;

  useLayoutEffect(() => { heading.current?.focus(); }, []);

  const reconcile = async () => {
    if (pending.current || !isCurrent()) return;
    pending.current = true;
    setResults([]);
    setState('checking');
    try {
      const latest = await check();
      if (!isCurrent()) return;
      setResults(latest);
      setState('checked');
    } catch {
      if (isCurrent()) setState('failed');
    } finally {
      pending.current = false;
    }
  };

  return (
    <section aria-labelledby="bulk-recovery-title"
      className="mt-5 max-w-3xl overflow-hidden rounded-2xl border border-border-light bg-white text-sm text-body shadow-sm [overflow-wrap:anywhere]">
      <div className="space-y-3 p-4 sm:p-6">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-amber-50 p-2 text-amber-800"><ClipboardCheck size={20} aria-hidden="true" /></span>
          <h2 id="bulk-recovery-title" ref={heading} tabIndex={-1} className="text-base font-semibold text-heading">
            Review bulk decisions
          </h2>
        </div>
        <p>The queue could not refresh after your review. Check the selected records before retrying.
          This check reads the current status without sending another approval.</p>
        <p role="status" className="rounded-xl bg-slate-50 p-3 font-medium text-heading">
          {state === 'initial' && `Selected records to check · ${count}`}
          {checking && 'Checking saved decisions…'}
          {state === 'failed' && 'Could not verify saved decisions. Check again or reload approvals.'}
          {state === 'checked' && `${approved} of ${count} currently approved. The original response is shown separately.`}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary inline-flex min-h-11 items-center gap-2 px-4"
            disabled={checking} onClick={reconcile}>
            <RefreshCw size={15} aria-hidden="true" /> Check saved decisions
          </button>
          <button type="button" className="btn-secondary min-h-11 px-4" disabled={checking}
            onClick={() => window.location.reload()}>Reload approvals</button>
        </div>
      </div>
      {results.length > 0 && (
        <ul aria-label="Checked decisions" className="divide-y divide-border-light border-t border-border-light">
          {results.map(row => (
            <li key={row.key} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto] sm:gap-x-6 sm:px-6">
              <span className="font-semibold text-heading">{row.label}</span>
              <span>Current status <strong className="text-heading">{row.status}</strong></span>
              <span className="sm:col-span-2">Original response · {row.outcome}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
