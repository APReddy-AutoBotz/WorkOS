import {useEffect, useRef, useState, type ReactNode} from 'react';
import {term, termPlural, termPluralTitle, termTitle} from '../config/terminology';
import {commercialDraftingService, isCommercialDraftingContextCurrent, type CommercialDraftingContext} from '../services/commercialDrafting';

type Portfolio = Awaited<ReturnType<typeof commercialDraftingService.portfolioMargins>>;
type Position = {after: string | null; previous: (string | null)[]};
const first: Position = {after: null, previous: []};
const labels = {Below:'Below threshold', AtOrAbove:'At or above threshold', Unavailable:'Percentage unavailable', Unretained:'No retained version'};

function BaseMargin({row}: {row: Portfolio['items'][number]}) {
  const base = row.base;
  if (!base) return row.version === null ? 'No retained native month' : 'No retained conversion';
  return <>
    <div>{base.margin === null ? 'Incomplete margin' : base.currency + ' ' + base.margin +
      (base.marginPercent === null ? '' : ' (' + base.marginPercent + '%)')}</div>
    <div>Base revision {base.revision} · {base.rateDate}
      {base.rateRevision === null ? ' · Same currency' : ' · Rate revision ' + base.rateRevision}</div>
  </>;
}

function MarginTable({label, compact, children}: {label: string; compact: ReactNode; children: ReactNode}) {
  return <div className="portfolio-controls">
    <label className="portfolio-wide"><input type="checkbox" /> Use wide {label} table</label>
    <dl className="portfolio-compact" aria-label={label}>{compact}</dl>
    <div role="region" aria-label={label + ' table'} tabIndex={0} className="overflow-x-auto rounded-lg border border-border-light">
      <table>{children}</table>
    </div>
  </div>;
}

function Coverage({base}: {base: NonNullable<Portfolio['baseCurrency']>}) {
  const {coverage, totals} = base;
  const noun = (count: number) => count === 1 ? term('engagement') : termPlural('engagement');
  const gaps = [
    coverage.unretained && coverage.unretained + ' without a native month',
    coverage.unconverted && coverage.unconverted + ' without a conversion',
    coverage.incomplete && coverage.incomplete + ' with incomplete costs or billing evidence',
  ].filter(Boolean);
  return <section className="space-y-3" aria-label="Organization-base portfolio coverage">
    <div className="billing-status">
      <p>Complete base-currency margins · {coverage.complete} of {coverage.visible} visible {noun(coverage.visible)}</p>
      {coverage.complete < coverage.visible && <p>Portfolio totals unavailable. {gaps.join(' · ')}</p>}
    </div>
    {totals.length > 0 && <MarginTable label="portfolio totals" compact={totals.map(total =>
      <div key={total.currency}>
        <dt>{total.currency}<span>{total.engagementCount} {noun(total.engagementCount)}</span></dt>
        <dd><span>Margin</span><strong>{total.margin}</strong>
          <span>{total.marginPercent === null ? 'Percentage unavailable' : total.marginPercent + '%'}</span>
          <span>Registered billable {total.billable}</span><span>Retained worker cost {total.retainedCost}</span>
        </dd>
      </div>)}>
      <caption>Organization-base portfolio totals</caption>
      <thead><tr><th>Currency</th><th>{termPluralTitle('engagement')}</th><th>Registered billable</th><th>Retained worker cost</th><th>Margin</th><th>Margin (%)</th></tr></thead>
      <tbody>{totals.map(total => <tr key={total.currency}><td>{total.currency}</td><td>{total.engagementCount}</td>
        <td>{total.billable}</td><td>{total.retainedCost}</td><td>{total.margin}</td><td>{total.marginPercent ?? 'Unavailable'}</td></tr>)}</tbody>
    </MarginTable>}
  </section>;
}

export function MarginPortfolio({context, today}: {context: CommercialDraftingContext; today: string}) {
  const latest = today.slice(0,7);
  const [month, setMonth] = useState(latest);
  const [threshold, setThreshold] = useState('');
  const [showBase, setShowBase] = useState(false);
  const [page, setPage] = useState<Portfolio | null>(null);
  const [pending, setPending] = useState(false);
  const [position, setPosition] = useState(first);
  const [failed, setFailed] = useState<'next' | 'previous' | 'first' | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const plural = termPlural('engagement');
  const valid = /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(threshold);

  useEffect(() => {
    if (page) heading.current?.focus();
  }, [page]);

  useEffect(() => {
    // Paging removes the initiating button. Respect focus moved elsewhere during the request.
    if (failed && document.activeElement === document.body) retry.current?.focus();
  }, [failed]);

  function reset() {
    setPage(null);
    setPosition(first);
    setFailed(null);
  }

  // Retain only the cursors. Each direction rechecks the current financial scope.
  async function inspect(target: Position, direction: NonNullable<typeof failed>) {
    setPending(true);
    setPage(null);
    setFailed(null);
    setPosition(target);
    try {
      const result = await commercialDraftingService.portfolioMargins(month + '-01', threshold, target.after, context, showBase);
      if (isCommercialDraftingContextCurrent(context)) setPage(result);
    } catch {
      if (isCommercialDraftingContextCurrent(context)) setFailed(direction);
    } finally {
      setPending(false);
    }
  }

  const {previous, after} = position;
  return <section aria-label="Managed-service margin portfolio" className="billing-review mb-6 min-w-0 space-y-3">
    <h3>Managed-service margin portfolio</h3>
    <fieldset disabled={pending} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] items-end gap-3">
      <label>Portfolio month<input type="month" value={month} max={latest} onChange={e => {setMonth(e.target.value); reset();}}/></label>
      <label>Margin threshold (%)<input value={threshold} onChange={e => {setThreshold(e.target.value); reset();}}/></label>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-4 shrink-0 accent-primary"
        checked={showBase} onChange={e => {setShowBase(e.target.checked); reset();}}/>Show organization-base currency</label>
      <button type="button" disabled={!month || month > latest || !valid} onClick={() => void inspect(first, 'first')}>Inspect portfolio</button>
    </fieldset>
    <p className="text-sm text-slate-600">The threshold applies to each native margin. Coverage and totals include all visible {plural}.</p>
    {threshold && !valid && <p role="alert">Enter a percentage with up to two decimal places, such as 12.5.</p>}
    {pending && <p role="status">Loading margins…</p>}
    {failed && <div className="space-y-2">
      <p role="status">Could not load the margin portfolio. Review your access and try again.</p>
      {failed !== 'first' && <button ref={retry} type="button" onClick={() => void inspect(position, failed)}>Retry {failed} {plural}</button>}
    </div>}
    {page && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 tabIndex={-1} ref={heading} className="scroll-mt-24 font-semibold text-heading">
          {month} · Page {previous.length + 1} · {page.items.length} {page.items.length === 1 ? term('engagement') : plural}
        </h4>
        <div className="flex flex-wrap gap-2">
          {previous.length > 0 && <button type="button" onClick={() => void inspect({
            after: previous[previous.length - 1], previous: previous.slice(0,-1),
          }, 'previous')}>Previous {plural}</button>}
          {page.next && <button type="button" onClick={() => void inspect({
            after: page.next, previous: [...previous, after],
          }, 'next')}>Next {plural}</button>}
        </div>
      </div>
      {page.baseCurrency && <Coverage base={page.baseCurrency}/>}
      {page.items.length ? <MarginTable label="retained margins" compact={page.items.map(row =>
        <div key={row.id}>
          <dt>{row.name}<span>{row.currency} · {row.version === null ? 'No version' : 'Version ' + row.version}</span></dt>
          <dd><span>Native margin</span><strong>{row.percent === null ? 'Unavailable' : row.percent + '%'}</strong>
            <span>{labels[row.status]}</span>
            {page.baseCurrency && <><span>Organization base</span><BaseMargin row={row}/></>}
          </dd>
        </div>)}>
        <caption>Latest retained margins for {month}</caption>
        <thead><tr><th>{termTitle('engagement')}</th><th>Native version</th><th>Native margin (%)</th><th>Native assessment</th>
          {page.baseCurrency && <th>Organization-base margin</th>}</tr></thead>
        <tbody>{page.items.map(row => <tr key={row.id}><td>{row.name}</td><td>{row.version ?? '-'}</td><td>{row.percent ?? '-'}</td>
          <td>{labels[row.status]}</td>{page.baseCurrency && <td><BaseMargin row={row}/></td>}</tr>)}</tbody>
      </MarginTable> : <p>No visible managed-service {plural} on this page.</p>}
      {(page.next || previous.length > 0) && <button type="button" onClick={() => heading.current?.focus()}>
        Back to page controls
      </button>}
    </>}
  </section>;
}
