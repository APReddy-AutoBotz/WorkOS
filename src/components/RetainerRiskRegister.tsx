import {useEffect, useRef, useState} from 'react';
import {ApiClientError} from '../services/apiClient';
import {commercialDraftingService, isCommercialDraftingContextCurrent, type CommercialDraftingContext} from '../services/commercialDrafting';
import type {RetainerFinding, RetainerRiskPage} from '../services/retainerRiskPage';

type Scan = RetainerRiskPage & {cursors: string[]};

function findingLabel(row: RetainerFinding) {
  switch (row.kind) {
    case 'missing_policy': return 'Capacity policy missing';
    case 'missing_assignments': return 'No engagements assigned for alerts';
    case 'owner_unavailable': return 'Assigned engagements needing an eligible owner: ' + row.count;
    case 'review_terms': return 'Review capacity coverage';
    case 'expiry': return row.hours + ' unused hours expired';
    case 'overconsumption': return row.hours + ' hours over capacity';
  }
}

function emptyMessage(routing: boolean, scanned: number) {
  if (!scanned) return routing ? 'No saved retainer versions to check.' : 'No governed retainer versions to check.';
  return routing ? 'No missing assignments or unavailable owners on this page.' : 'No retainer capacity findings on this page.';
}

export function RetainerRiskRegister({context}: {context: CommercialDraftingContext}) {
  const [page, setPage] = useState<Scan | null>(null);
  const [message, setMessage] = useState('');
  const [routing, setRouting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const pending = useRef(false);
  const notice = useRef<HTMLParagraphElement>(null);
  const moving = useRef(false);

  useEffect(() => {
    if (!busy && moving.current) {
      notice.current?.focus();
      moving.current = false;
    }
  }, [busy]);

  async function load(direction: 'start' | 'next' | 'previous') {
    if (pending.current || denied || !isCommercialDraftingContextCurrent(context)) return;
    const cursors = direction === 'next' && page?.nextAfter ? [...page.cursors, page.nextAfter]
      : direction === 'previous' && page ? page.cursors.slice(0, -1) : [];
    pending.current = true;
    moving.current = direction !== 'start';
    setBusy(true);
    setMessage('');
    setPage(null);
    try {
      const next = await commercialDraftingService.retainerRisks(cursors.at(-1) ?? null, context, routing);
      if (!isCommercialDraftingContextCurrent(context)) return;
      if (direction !== 'start' && next.asOf !== page?.asOf) {
        setMessage('The UTC date changed. Start the retainer check again.');
      } else if (cursors.length && !next.scannedVersions) {
        setMessage('The available versions changed. Start the retainer check again.');
      } else {
        setPage({...next, cursors});
      }
    } catch (error) {
      if (!isCommercialDraftingContextCurrent(context)) return;
      if (error instanceof ApiClientError && [401, 403].includes(error.status)) {
        setDenied(true);
        setMessage('Retainer access could not be confirmed. Reload the workspace with the required access.');
      } else {
        setMessage('Could not verify this page. Start the retainer check again.');
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <fieldset disabled={busy || denied} className="mb-5 min-w-0 rounded-xl border border-border-light bg-bg-secondary p-4 text-sm">
    <legend className="px-1 font-semibold text-heading">Retainer capacity risks</legend>
    <label className="flex min-h-11 cursor-pointer items-center gap-3">
      <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={routing}
        onChange={event => {setRouting(event.target.checked); setPage(null); setMessage('');}}/>
      Show missing retainer assignments or owners
    </label>
    <p className="mb-3 text-body">{routing
      ? 'Check alert assignments for all saved versions, including unused versions.'
      : 'Check each activated or adopted version for expired hours, overuse and gaps in coverage.'}</p>
    <button type="button" className="btn-primary min-h-11" onClick={() => void load('start')}>
      {routing ? 'Check retainer alert assignments' : 'Check governed retainer versions'}
    </button>
    {busy && <p role="status" className="mt-3">Checking retainer versions…</p>}
    {message && <p ref={notice} role="alert" tabIndex={-1}
      className="mt-3 scroll-mt-20 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">{message}</p>}
    {page && <div className="mt-4 space-y-3">
      <p role="status" ref={notice} tabIndex={-1} className="scroll-mt-20 text-body">
        <span className="font-semibold text-heading">Page {page.cursors.length + 1}</span> · {page.asOf} UTC
        <span className="block">{page.scannedVersions} {routing ? 'saved' : 'governed'} {page.scannedVersions === 1 ? 'version' : 'versions'} checked
          {page.nextAfter && ' · More versions available'}</span>
        {page.findings.length ? <span>{page.findings.length} {page.findings.length === 1 ? 'finding' : 'findings'} on this page</span>
          : <span>{emptyMessage(routing, page.scannedVersions)}</span>}
      </p>
      {page.findings.length > 0 && <ul aria-label={routing ? 'Alert assignment findings' : 'Capacity findings'}
        tabIndex={page.findings.length > 3 ? 0 : undefined} className="max-h-96 space-y-2 overflow-y-auto">
        {page.findings.map(row => <li key={JSON.stringify([row.versionId, 'startsOn' in row ? row.startsOn : null])}
          className="break-words rounded-lg border border-border-light bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <strong className="min-w-0 text-heading">{row.number}</strong>
            <span className="text-xs text-body">Version {row.version}</span>
          </div>
          {'startsOn' in row && <p className="mt-1 text-xs tabular-nums text-body">{row.startsOn} through {row.endsOn}</p>}
          <p className="mt-2 w-fit rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold tabular-nums text-amber-950">
            {findingLabel(row)}
          </p>
        </li>)}
      </ul>}
      {(page.cursors.length > 0 || page.nextAfter) && <div className="flex flex-wrap justify-between gap-2">
        {page.cursors.length > 0 && <button type="button" className="btn-secondary min-h-11"
          onClick={() => void load('previous')}>Previous retainer versions</button>}
        {page.nextAfter && <button type="button" className="btn-secondary min-h-11"
          onClick={() => void load('next')}>Check next retainer versions</button>}
      </div>}
    </div>}
  </fieldset>;
}
